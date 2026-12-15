'use server'

import crypto from 'node:crypto'
import { headers } from 'next/headers'
import { revalidatePath, updateTag } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireRole } from '@/lib/auth/session'
import { getManilaTodayISO, normalizePHPhone } from '@/lib/formatters'
import {
  SERVICE_BRANCHES,
  getApplianceDisplayName,
  getDefaultApplianceIcon,
  getServiceBookingFeePhp,
  getServiceFullPricePhp,
} from '@/lib/constants'
import { formatAppError, logServerError } from '@/lib/errors'
import { dispatchNotifications, notifyAdminsServer, revalidateNotificationTags } from '@/lib/notifications'
import { computeRecommendedPriority } from '@/lib/priority'
import { getTicketPaymentSummary } from '@/lib/payments'
import {
  createPayMongoCheckoutSession,
  retrievePayMongoCheckoutSession,
} from '@/lib/paymongo'
import {
  cleanupUnpaidBookingCheckout,
  finalizePayMongoCheckoutSession,
} from '@/lib/paymongo-checkout'
import type { RepairDetailView } from '@/types/database'
import {
  applianceSchema,
  customerPaymentSchema,
  customerProfileSchema,
  repairBookingSchema,
  rescheduleAppointmentSchema,
  type ApplianceInput,
  type CustomerPaymentInput,
  type CustomerProfileInput,
  type RepairBookingInput,
  type RescheduleAppointmentInput,
} from '../schemas/customer-schemas'

async function getRequestOrigin(): Promise<string> {
  const hdrs = await headers()
  const host = hdrs.get('x-forwarded-host') ?? hdrs.get('host') ?? 'localhost:3000'
  const proto =
    hdrs.get('x-forwarded-proto') ??
    (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https')
  return `${proto}://${host}`
}

function generateCheckoutSessionId(): string {
  return `PAY-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
}

export type ActionResult<T = void> =
  | { success: true; message: string; data?: T }
  | { success: false; error: string }

function revalidateCustomerApplianceTags(customerId: string) {
  updateTag(`customer-appliances:${customerId}`)
  updateTag('admin-appliances')
  revalidateNotificationTags([customerId])
}

function revalidateCustomerBookingTags(customerId: string, technicianId?: string | null) {
  updateTag(`customer-repairs:${customerId}`)
  updateTag(`customer-appointments:${customerId}`)
  if (technicianId) {
    updateTag(`technician-repairs:${technicianId}`)
    updateTag(`technician-appointments:${technicianId}`)
  }
  updateTag('admin-repairs')
  updateTag('admin-appointments')
  revalidateNotificationTags([customerId, technicianId])
}

export async function createApplianceAction(input: ApplianceInput): Promise<ActionResult> {
  const profile = await requireRole('customer')
  const parsed = applianceSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Please check the appliance details.' }
  }

  const supabase = await createClient()
  const purchaseDateUnknown =
    Boolean(parsed.data.purchase_date_unknown) || !parsed.data.purchase_date?.trim()
  const basePayload = {
    customer_id: profile.user_id,
    appliance_name: parsed.data.appliance_name.trim(),
    brand: parsed.data.brand,
    category: parsed.data.category,
    model_number: parsed.data.model_number,
    serial_number: parsed.data.serial_number.toUpperCase(),
    purchase_date: purchaseDateUnknown ? null : parsed.data.purchase_date?.trim() || null,
    purchase_date_unknown: purchaseDateUnknown,
    notes: parsed.data.notes || null,
    registration_status: 'pending_verification',
  }
  const resolvedIcon = parsed.data.icon ?? getDefaultApplianceIcon(parsed.data.category)
  const displayName = getApplianceDisplayName(basePayload)

  let { data: inserted, error } = await supabase
    .from('customer_appliances')
    .insert({ ...basePayload, icon: resolvedIcon })
    .select('appliance_id')
    .single()

  // Graceful fallback if migration 006 (icon column) has not been applied yet
  if (error && (error.code === '42703' || error.code === 'PGRST204' || error.message?.includes("'icon'"))) {
    ;({ data: inserted, error } = await supabase
      .from('customer_appliances')
      .insert(basePayload)
      .select('appliance_id')
      .single())
  }

  if (error || !inserted) {
    if (error?.code === '23505') {
      return {
        success: false,
        error: 'An appliance with this serial number is already saved on your account.',
      }
    }
    await logServerError({ source: 'createApplianceAction', error, userId: profile.user_id })
    return { success: false, error: formatAppError(error, 'Could not save appliance.') }
  }

  await notifyAdminsServer({
    actorId: profile.user_id,
    requiredFeature: 'appliances',
    type: 'appliance_registered',
    severity: 'info',
    title: 'New Appliance Pending Verification',
    message: `${profile.first_name} ${profile.last_name} registered ${displayName} (${parsed.data.brand} ${parsed.data.model_number}).`,
    entity_type: 'appliance',
    entity_id: inserted.appliance_id,
    action_url: '/admin/appliances',
  })

  revalidateCustomerApplianceTags(profile.user_id)
  return { success: true, message: 'Appliance saved to your account.' }
}

export async function updateApplianceAction(
  applianceId: string,
  input: ApplianceInput
): Promise<ActionResult> {
  const profile = await requireRole('customer')
  const parsed = applianceSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Please check the appliance details.' }
  }

  const supabase = await createClient()
  const purchaseDateUnknown =
    Boolean(parsed.data.purchase_date_unknown) || !parsed.data.purchase_date?.trim()
  const basePayload = {
    appliance_name: parsed.data.appliance_name.trim(),
    brand: parsed.data.brand,
    category: parsed.data.category,
    model_number: parsed.data.model_number,
    serial_number: parsed.data.serial_number.toUpperCase(),
    purchase_date: purchaseDateUnknown ? null : parsed.data.purchase_date?.trim() || null,
    purchase_date_unknown: purchaseDateUnknown,
    notes: parsed.data.notes || null,
  }
  const resolvedIcon = parsed.data.icon ?? getDefaultApplianceIcon(parsed.data.category)

  let { error } = await supabase
    .from('customer_appliances')
    .update({ ...basePayload, icon: resolvedIcon })
    .eq('appliance_id', applianceId)
    .eq('customer_id', profile.user_id)

  if (error && (error.code === '42703' || error.code === 'PGRST204' || error.message?.includes("'icon'"))) {
    ;({ error } = await supabase
      .from('customer_appliances')
      .update(basePayload)
      .eq('appliance_id', applianceId)
      .eq('customer_id', profile.user_id))
  }

  if (error) {
    if (error.code === '23505') {
      return { success: false, error: 'That serial number is already used on another saved appliance.' }
    }
    await logServerError({ source: 'updateApplianceAction', error, userId: profile.user_id })
    return { success: false, error: formatAppError(error) }
  }

  revalidateCustomerApplianceTags(profile.user_id)
  return { success: true, message: 'Appliance details updated.' }
}

export async function deleteOrCancelApplianceAction(
  applianceId: string,
  mode: 'cancel' | 'delete'
): Promise<ActionResult> {
  const profile = await requireRole('customer')
  const supabase = await createClient()

  const { count: linkedRepairs } = await supabase
    .from('repair')
    .select('ticket_id', { count: 'exact', head: true })
    .eq('appliance_id', applianceId)

  if (mode === 'delete') {
    if ((linkedRepairs ?? 0) > 0) {
      return {
        success: false,
        error: 'This appliance has past visits so it cannot be deleted. You can mark it as removed instead.',
      }
    }

    const { error } = await supabase
      .from('customer_appliances')
      .delete()
      .eq('appliance_id', applianceId)
      .eq('customer_id', profile.user_id)

    if (error) {
      await logServerError({ source: 'deleteOrCancelApplianceAction.delete', error, userId: profile.user_id })
      return { success: false, error: formatAppError(error) }
    }

    revalidateCustomerApplianceTags(profile.user_id)
    return { success: true, message: 'Appliance removed.' }
  }

  const { error } = await supabase
    .from('customer_appliances')
    .update({ registration_status: 'cancelled' })
    .eq('appliance_id', applianceId)
    .eq('customer_id', profile.user_id)

  if (error) {
    await logServerError({ source: 'deleteOrCancelApplianceAction.cancel', error, userId: profile.user_id })
    return { success: false, error: formatAppError(error) }
  }

  revalidateCustomerApplianceTags(profile.user_id)
  return { success: true, message: 'Appliance marked as inactive.' }
}

export async function createBookingCheckoutAction(
  input: RepairBookingInput
): Promise<ActionResult<{ checkoutUrl: string; sessionId: string; amountPhp: number }>> {
  const profile = await requireRole('customer')
  const parsed = repairBookingSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Please check your booking details.' }
  }

  if (parsed.data.scheduled_date < getManilaTodayISO()) {
    return { success: false, error: 'Please choose today or an upcoming date for your visit.' }
  }

  const supabase = await createClient()
  const { data: appliance, error: appErr } = await supabase
    .from('customer_appliances')
    .select('appliance_id, appliance_name, brand, category, model_number, registration_status')
    .eq('appliance_id', parsed.data.appliance_id)
    .eq('customer_id', profile.user_id)
    .maybeSingle()

  if (appErr || !appliance) {
    return { success: false, error: 'Please select one of your saved appliances.' }
  }

  if (appliance.registration_status === 'cancelled') {
    return { success: false, error: 'Inactive appliances cannot be booked for a home visit.' }
  }

  const paymentMode = parsed.data.payment_mode
  const paymentType = paymentMode === 'full_payment' ? 'full_payment' : 'service_fee'
  const serviceFeePhp = getServiceBookingFeePhp(parsed.data.service_type)
  const fullPricePhp = getServiceFullPricePhp(parsed.data.service_type)
  const amountPhp = paymentMode === 'full_payment' ? fullPricePhp : serviceFeePhp
  const admin = createAdminClient()

  // Prevent accidental double checkout/payment for an identical awaiting_deposit booking
  const { data: openDrafts } = await admin
    .from('repair')
    .select(
      'ticket_id, appliance_id, service_type, scheduled_date, appointments(time_slot), payments(payment_id, payment_type, paymongo_checkout_id, checkout_url, payment_status, created_at)'
    )
    .eq('customer_id', profile.user_id)
    .eq('status', 'awaiting_deposit')
    .order('created_at', { ascending: false })

  for (const draft of openDrafts ?? []) {
    const draftApts = Array.isArray(draft.appointments)
      ? draft.appointments
      : draft.appointments
        ? [draft.appointments]
        : []
    const draftPays = Array.isArray(draft.payments)
      ? draft.payments
      : draft.payments
        ? [draft.payments]
        : []
    const draftSlot = (draftApts[0] as { time_slot?: string } | undefined)?.time_slot
    const draftPayment = (draftPays[0] ?? null) as {
      payment_id?: string
      payment_type?: string
      paymongo_checkout_id?: string | null
      checkout_url?: string | null
      payment_status?: string
      created_at?: string
    } | null

    if (!draftPayment?.payment_id) continue

    const isSameSlotRequest =
      draft.appliance_id === parsed.data.appliance_id &&
      draft.service_type === parsed.data.service_type &&
      draft.scheduled_date === parsed.data.scheduled_date &&
      draftSlot === parsed.data.time_slot

    if (!draftPayment.paymongo_checkout_id) {
      if (isSameSlotRequest) {
        await admin.rpc('rpc_cleanup_unpaid_booking_checkout', {
          p_payment_id: draftPayment.payment_id,
        })
      }
      continue
    }

    try {
      const existingPm = await retrievePayMongoCheckoutSession(draftPayment.paymongo_checkout_id)
      if (existingPm.paidPayment || existingPm.paymentIntentStatus === 'succeeded') {
        await finalizePayMongoCheckoutSession({
          sessionId: draftPayment.payment_id,
          expectedCustomerId: profile.user_id,
        })
        if (isSameSlotRequest) {
          return {
            success: false,
            error: 'Your payment for this home visit was already completed and your booking has been placed!',
          }
        }
        continue
      }

      if (
        isSameSlotRequest &&
        existingPm.status === 'active' &&
        draftPayment.payment_type === paymentType &&
        draftPayment.checkout_url
      ) {
        return {
          success: true,
          message: 'Resuming your open PayMongo checkout session.',
          data: {
            checkoutUrl: draftPayment.checkout_url,
            sessionId: draftPayment.payment_id,
            amountPhp,
          },
        }
      }

      if (isSameSlotRequest || existingPm.status !== 'active') {
        await admin.rpc('rpc_cleanup_unpaid_booking_checkout', {
          p_payment_id: draftPayment.payment_id,
        })
      }
    } catch {
      await admin.rpc('rpc_cleanup_unpaid_booking_checkout', {
        p_payment_id: draftPayment.payment_id,
      })
    }
  }

  const sessionId = generateCheckoutSessionId()
  const origin = await getRequestOrigin()
  const successUrl = `${origin}/api/paymongo/callback?session_id=${encodeURIComponent(sessionId)}`
  const cancelUrl = `${origin}/customer/bookings?payment_cancelled=1&session_id=${encodeURIComponent(sessionId)}`
  const applianceDisplayName = getApplianceDisplayName(appliance)

  const checkoutDescription =
    paymentMode === 'full_payment'
      ? `Full upfront payment (${parsed.data.scheduled_date}, ${parsed.data.time_slot}) — includes PHP ${serviceFeePhp.toFixed(2)} non-refundable service fee.`
      : `Service Fee (Non-Refundable) (${parsed.data.scheduled_date}, ${parsed.data.time_slot}) — remaining balance due after repair.`

  let createdTicketId: string | null = null

  try {
    const pmSession = await createPayMongoCheckoutSession({
      amountPhp,
      lineItemName: `Spindle Home Visit — ${applianceDisplayName}`,
      description: checkoutDescription,
      referenceNumber: sessionId,
      successUrl,
      cancelUrl,
      customerName: `${profile.first_name} ${profile.last_name}`.trim(),
      customerEmail: profile.email,
      customerPhone: profile.phone ?? undefined,
      metadata: {
        spindle_payment_id: sessionId,
        spindle_session_id: sessionId,
        spindle_kind: 'booking_deposit',
        payment_type: paymentType,
        customer_id: profile.user_id,
      },
    })

    const { priority: resolvedPriority } = computeRecommendedPriority({
      applianceCategory: appliance.category,
      serviceType: parsed.data.service_type,
      scheduledDate: parsed.data.scheduled_date,
      issueDescription: parsed.data.issue_description,
      isUrgentSafety: parsed.data.is_urgent_safety,
    })

    const { data: insertedRepair, error: repairInsertErr } = await admin
      .from('repair')
      .insert({
        customer_id: profile.user_id,
        appliance_id: parsed.data.appliance_id,
        service_type: parsed.data.service_type,
        ticket_source: 'app',
        is_urgent_safety: parsed.data.is_urgent_safety,
        issue_description: parsed.data.issue_description.trim(),
        status: 'awaiting_deposit',
        priority: resolvedPriority,
        estimated_cost_php: fullPricePhp,
        final_cost_php: paymentMode === 'full_payment' ? fullPricePhp : null,
        service_fee_php: serviceFeePhp,
        scheduled_date: parsed.data.scheduled_date,
      })
      .select('ticket_id')
      .single()

    if (repairInsertErr || !insertedRepair) {
      await logServerError({
        source: 'createBookingCheckoutAction.insertRepair',
        error: repairInsertErr ?? new Error('Repair insert failed'),
        userId: profile.user_id,
      })
      return { success: false, error: formatAppError(repairInsertErr) }
    }

    createdTicketId = insertedRepair.ticket_id

    const { error: aptInsertErr } = await admin.from('appointments').insert({
      ticket_id: createdTicketId,
      branch_name: profile.branch_location ?? SERVICE_BRANCHES[1],
      time_slot: parsed.data.time_slot,
      appointment_status: 'requested',
      remarks: parsed.data.remarks?.trim() || null,
    })

    if (aptInsertErr) {
      await admin.from('repair').delete().eq('ticket_id', createdTicketId)
      await logServerError({
        source: 'createBookingCheckoutAction.insertAppointment',
        error: aptInsertErr,
        userId: profile.user_id,
      })
      return { success: false, error: formatAppError(aptInsertErr) }
    }

    const { error: insertErr } = await admin.from('payments').insert({
      payment_id: sessionId,
      ticket_id: createdTicketId,
      payment_method: null,
      amount_php: amountPhp,
      reference_no: null,
      payment_status: 'awaiting_payment',
      payment_type: paymentType,
      paymongo_checkout_id: pmSession.id,
      checkout_url: pmSession.checkoutUrl,
      remarks: parsed.data.remarks?.trim() || null,
    })

    if (insertErr) {
      await admin.from('repair').delete().eq('ticket_id', createdTicketId)
      await logServerError({
        source: 'createBookingCheckoutAction.insertSession',
        error: insertErr,
        userId: profile.user_id,
      })
      return { success: false, error: formatAppError(insertErr) }
    }

    revalidateCustomerBookingTags(profile.user_id)

    return {
      success: true,
      message: 'Checkout ready. Redirecting to PayMongo...',
      data: {
        checkoutUrl: pmSession.checkoutUrl,
        sessionId,
        amountPhp,
      },
    }
  } catch (err) {
    if (createdTicketId) {
      await admin.from('payments').delete().eq('ticket_id', createdTicketId)
      await admin.from('repair').delete().eq('ticket_id', createdTicketId)
    }
    await logServerError({
      source: 'createBookingCheckoutAction',
      error: err,
      userId: profile.user_id,
    })
    return {
      success: false,
      error: formatAppError(err, 'Unable to start PayMongo checkout.'),
    }
  }
}

export async function rescheduleAppointmentAction(
  input: RescheduleAppointmentInput
): Promise<ActionResult> {
  const profile = await requireRole('customer')
  const parsed = rescheduleAppointmentSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Please choose a valid date and window.' }
  }

  if (parsed.data.scheduled_date < getManilaTodayISO()) {
    return { success: false, error: 'Please choose today or an upcoming date.' }
  }

  const supabase = await createClient()
  const { data: appointment, error: fetchError } = await supabase
    .from('v_appointment_details')
    .select('appointment_id, ticket_id, technician_id, appointment_status, repair_status')
    .eq('appointment_id', parsed.data.appointment_id)
    .eq('customer_id', profile.user_id)
    .single()

  if (fetchError || !appointment) {
    return { success: false, error: 'We could not find that visit.' }
  }

  if (
    ['completed', 'cancelled'].includes(appointment.appointment_status) ||
    appointment.repair_status === 'awaiting_deposit'
  ) {
    return { success: false, error: 'This visit cannot be moved right now.' }
  }

  if (appointment.technician_id) {
    const admin = createAdminClient()
    const { count: conflictCount } = await admin
      .from('v_appointment_details')
      .select('appointment_id', { count: 'exact', head: true })
      .eq('technician_id', appointment.technician_id)
      .eq('scheduled_date', parsed.data.scheduled_date)
      .eq('time_slot', parsed.data.time_slot)
      .neq('repair_status', 'awaiting_deposit')
      .not('appointment_status', 'in', '(cancelled,completed)')
      .neq('appointment_id', appointment.appointment_id)

    if ((conflictCount ?? 0) > 0) {
      return {
        success: false,
        error: 'That time window is already taken for your assigned technician. Please choose another window or date.',
      }
    }
  }

  const { error: updateAptError } = await supabase
    .from('appointments')
    .update({
      time_slot: parsed.data.time_slot,
      appointment_status: 'rescheduled',
      remarks: parsed.data.remarks || null,
    })
    .eq('appointment_id', appointment.appointment_id)

  if (updateAptError) {
    await logServerError({ source: 'rescheduleAppointmentAction', error: updateAptError, userId: profile.user_id })
    return { success: false, error: formatAppError(updateAptError) }
  }

  await supabase
    .from('repair')
    .update({ scheduled_date: parsed.data.scheduled_date })
    .eq('ticket_id', appointment.ticket_id)
    .eq('customer_id', profile.user_id)

  if (appointment.technician_id) {
    await dispatchNotifications([
      {
        recipient_id: appointment.technician_id,
        actor_id: profile.user_id,
        type: 'appointment_rescheduled',
        severity: 'warning',
        title: `Customer Rescheduled (${appointment.ticket_id})`,
        message: `${profile.first_name} ${profile.last_name} moved visit to ${parsed.data.scheduled_date} (${parsed.data.time_slot}).`,
        entity_type: 'appointment',
        entity_id: appointment.appointment_id,
        action_url: `/technician/jobs?ticket=${appointment.ticket_id}`,
      },
    ])
  }

  await notifyAdminsServer({
    actorId: profile.user_id,
    requiredFeature: 'repairs',
    type: 'appointment_rescheduled',
    severity: 'info',
    title: `Visit Rescheduled (${appointment.ticket_id})`,
    message: `${profile.first_name} ${profile.last_name} rescheduled to ${parsed.data.scheduled_date} (${parsed.data.time_slot}).`,
    entity_type: 'appointment',
    entity_id: appointment.appointment_id,
    action_url: `/admin/repairs?ticket=${appointment.ticket_id}`,
  })

  revalidateCustomerBookingTags(profile.user_id, appointment.technician_id)
  return { success: true, message: 'Visit schedule updated.' }
}

export async function cancelRepairTicketAction(ticketId: string): Promise<ActionResult> {
  const profile = await requireRole('customer')
  const supabase = await createClient()

  const { data: repair, error: fetchError } = await supabase
    .from('repair')
    .select('ticket_id, status, technician_id')
    .eq('ticket_id', ticketId)
    .eq('customer_id', profile.user_id)
    .single()

  if (fetchError || !repair) {
    return { success: false, error: 'Booking not found.' }
  }

  if (!['awaiting_deposit', 'pending', 'confirmed'].includes(repair.status)) {
    return {
      success: false,
      error: 'A technician is already on this booking. Please contact support if you need to cancel.',
    }
  }

  if (repair.status === 'awaiting_deposit') {
    const admin = createAdminClient()
    const { data: paymentRow } = await admin
      .from('payments')
      .select('payment_id')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (paymentRow?.payment_id) {
      const outcome = await cleanupUnpaidBookingCheckout({
        sessionId: paymentRow.payment_id,
        expectedCustomerId: profile.user_id,
      })
      if (outcome.finalized) {
        return {
          success: false,
          error: 'Your PayMongo payment just completed and this booking is now active.',
        }
      }
      if (outcome.cleaned) {
        return { success: true, message: 'Unpaid booking draft discarded.' }
      }
    }
  }

  const { error: repairErr } = await supabase
    .from('repair')
    .update({ status: 'cancelled' })
    .eq('ticket_id', ticketId)
    .eq('customer_id', profile.user_id)

  if (repairErr) {
    await logServerError({ source: 'cancelRepairTicketAction', error: repairErr, userId: profile.user_id })
    return { success: false, error: formatAppError(repairErr) }
  }

  if (repair.technician_id) {
    await dispatchNotifications([
      {
        recipient_id: repair.technician_id,
        actor_id: profile.user_id,
        type: 'ticket_cancelled',
        severity: 'warning',
        title: `Booking Cancelled (${ticketId})`,
        message: `${profile.first_name} ${profile.last_name} cancelled this home visit.`,
        entity_type: 'repair',
        entity_id: ticketId,
        action_url: '/technician/jobs',
      },
    ])
  }

  await notifyAdminsServer({
    actorId: profile.user_id,
    requiredFeature: 'repairs',
    type: 'ticket_cancelled',
    severity: 'warning',
    title: `Booking Cancelled by Customer (${ticketId})`,
    message: `${profile.first_name} ${profile.last_name} cancelled ticket ${ticketId}.`,
    entity_type: 'repair',
    entity_id: ticketId,
    action_url: `/admin/repairs?ticket=${ticketId}`,
  })

  revalidateCustomerBookingTags(profile.user_id, repair.technician_id)
  return { success: true, message: 'Your booking has been cancelled.' }
}

export async function createTicketPaymentCheckoutAction(
  input: CustomerPaymentInput
): Promise<ActionResult<{ checkoutUrl: string; sessionId: string }>> {
  const profile = await requireRole('customer')
  const parsed = customerPaymentSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Please check your payment details.' }
  }

  const supabase = await createClient()
  const { data: repairRow, error: repairErr } = await supabase
    .from('v_repair_details')
    .select('*')
    .eq('ticket_id', parsed.data.ticket_id)
    .eq('customer_id', profile.user_id)
    .maybeSingle()

  if (repairErr || !repairRow) {
    return { success: false, error: 'We could not find that booking.' }
  }

  const repair = repairRow as RepairDetailView
  const summary = getTicketPaymentSummary(repair)

  if (repair.status === 'cancelled' || repair.status === 'completed') {
    return { success: false, error: 'This booking is already completed or cancelled.' }
  }

  if (!summary.hasFinalBill) {
    return {
      success: false,
      error: 'Your technician has not posted the final service bill yet.',
    }
  }

  if (summary.payableRemaining <= 0) {
    return {
      success: false,
      error: summary.isCoveredByPending
        ? 'Your remaining balance is already covered by a payment being verified.'
        : 'This booking is already paid in full.',
    }
  }

  if (parsed.data.amount_php > summary.payableRemaining) {
    return {
      success: false,
      error: `Payment amount exceeds your remaining unpaid balance of PHP ${summary.payableRemaining.toFixed(2)}.`,
    }
  }

  const admin = createAdminClient()

  // Check if an open PayMongo checkout session already exists for this ticket to avoid double charging
  const { data: openSessions } = await admin
    .from('payments')
    .select('payment_id, amount_php, paymongo_checkout_id, checkout_url')
    .eq('ticket_id', repair.ticket_id)
    .eq('payment_type', 'balance')
    .eq('payment_status', 'awaiting_payment')
    .order('created_at', { ascending: false })

  for (const openSession of openSessions ?? []) {
    if (!openSession.paymongo_checkout_id) continue
    try {
      const pmCheck = await retrievePayMongoCheckoutSession(openSession.paymongo_checkout_id)
      if (pmCheck.paidPayment || pmCheck.paymentIntentStatus === 'succeeded') {
        await finalizePayMongoCheckoutSession({
          sessionId: openSession.payment_id,
          expectedCustomerId: profile.user_id,
        })
        return {
          success: false,
          error: 'A completed PayMongo payment was found for this booking and has now been applied!',
        }
      }
      if (
        pmCheck.status === 'active' &&
        Math.abs(Number(openSession.amount_php) - parsed.data.amount_php) < 0.01 &&
        openSession.checkout_url
      ) {
        return {
          success: true,
          message: 'Resuming your active PayMongo checkout session.',
          data: {
            checkoutUrl: openSession.checkout_url,
            sessionId: openSession.payment_id,
          },
        }
      }
      await admin
        .from('payments')
        .update({ payment_status: 'cancelled' })
        .eq('payment_id', openSession.payment_id)
    } catch {
      await admin
        .from('payments')
        .update({ payment_status: 'expired' })
        .eq('payment_id', openSession.payment_id)
    }
  }

  const sessionId = generateCheckoutSessionId()
  const origin = await getRequestOrigin()
  const successUrl = `${origin}/api/paymongo/callback?session_id=${encodeURIComponent(sessionId)}`
  const cancelUrl = `${origin}/customer/payments?payment_cancelled=1&ticket=${encodeURIComponent(repair.ticket_id)}`

  try {
    const pmSession = await createPayMongoCheckoutSession({
      amountPhp: parsed.data.amount_php,
      lineItemName: `${getApplianceDisplayName(repair)} (${repair.ticket_id})`,
      description: `Service balance payment for ${repair.ticket_id}`,
      referenceNumber: `${repair.ticket_id}-${sessionId}`,
      successUrl,
      cancelUrl,
      customerName: `${profile.first_name} ${profile.last_name}`.trim(),
      customerEmail: profile.email,
      customerPhone: profile.phone ?? undefined,
      metadata: {
        spindle_payment_id: sessionId,
        spindle_session_id: sessionId,
        spindle_kind: 'ticket_balance',
        ticket_id: repair.ticket_id,
        customer_id: profile.user_id,
      },
    })

    const { error: insertErr } = await admin.from('payments').insert({
      payment_id: sessionId,
      ticket_id: repair.ticket_id,
      payment_method: null,
      amount_php: parsed.data.amount_php,
      reference_no: null,
      remarks: parsed.data.remarks || null,
      paymongo_checkout_id: pmSession.id,
      checkout_url: pmSession.checkoutUrl,
      payment_status: 'awaiting_payment',
      payment_type: 'balance',
    })

    if (insertErr) {
      await logServerError({
        source: 'createTicketPaymentCheckoutAction.insertSession',
        error: insertErr,
        userId: profile.user_id,
      })
      return { success: false, error: formatAppError(insertErr) }
    }

    return {
      success: true,
      message: 'Checkout ready. Redirecting to PayMongo...',
      data: {
        checkoutUrl: pmSession.checkoutUrl,
        sessionId,
      },
    }
  } catch (err) {
    await logServerError({
      source: 'createTicketPaymentCheckoutAction',
      error: err,
      userId: profile.user_id,
    })
    return {
      success: false,
      error: formatAppError(err, 'Unable to start PayMongo checkout.'),
    }
  }
}

export async function updateCustomerProfileAction(
  input: CustomerProfileInput
): Promise<ActionResult> {
  const profile = await requireRole('customer')
  const parsed = customerProfileSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Please check your profile details.' }
  }

  const supabase = await createClient()
  const { error } = await supabase
    .from('users')
    .update({
      first_name: parsed.data.first_name.trim(),
      middle_name: parsed.data.middle_name?.trim() || null,
      last_name: parsed.data.last_name.trim(),
      phone: normalizePHPhone(parsed.data.phone),
      branch_location: parsed.data.branch_location,
      address_street: parsed.data.address_street.trim(),
      address_barangay: parsed.data.address_barangay.trim(),
      address_city: parsed.data.address_city.trim(),
      address_province: parsed.data.address_province.trim(),
      address_zip_code: parsed.data.address_zip_code.trim(),
    })
    .eq('user_id', profile.user_id)

  if (error) {
    await logServerError({ source: 'updateCustomerProfileAction', error, userId: profile.user_id })
    return { success: false, error: formatAppError(error) }
  }

  updateTag(profile.auth_user_id ? `user-profile:${profile.auth_user_id}` : 'user-profile')
  updateTag('admin-users')
  revalidatePath('/customer', 'layout')
  return { success: true, message: 'Your profile details have been saved.' }
}

export async function deactivateCustomerAccountAction(): Promise<ActionResult> {
  const profile = await requireRole('customer')
  const supabase = await createClient()

  const { error } = await supabase
    .from('users')
    .update({ is_active: false })
    .eq('user_id', profile.user_id)

  if (error) {
    return { success: false, error: formatAppError(error) }
  }

  updateTag(profile.auth_user_id ? `user-profile:${profile.auth_user_id}` : 'user-profile')
  updateTag('admin-users')
  await supabase.auth.signOut()
  redirect('/login?error=account_inactive')
}

export async function customerRequestRefundAction(
  ticketId: string,
  reason?: string
): Promise<ActionResult<{ refundableAmountPhp: number; serviceFeePhp: number }>> {
  const profile = await requireRole('customer')
  const supabase = await createClient()

  const { data: repairInfo } = await supabase
    .from('repair')
    .select('technician_id')
    .eq('ticket_id', ticketId)
    .eq('customer_id', profile.user_id)
    .maybeSingle()

  const { data, error } = await supabase.rpc('rpc_request_ticket_refund', {
    p_ticket_id: ticketId,
    p_reason: reason?.trim() || 'Booking cancelled; customer requested refundable balance',
  })

  if (error) {
    await logServerError({
      source: 'customerRequestRefundAction',
      error,
      userId: profile.user_id,
      context: { ticketId },
    })
    return { success: false, error: formatAppError(error) }
  }

  const row = Array.isArray(data) ? data[0] : data
  const refundableAmountPhp = Number(row?.refundable_amount_php ?? 0)
  const serviceFeePhp = Number(row?.service_fee_php ?? 0)

  updateTag(`customer-repairs:${profile.user_id}`)
  updateTag(`customer-payments:${profile.user_id}`)
  updateTag('admin-repairs')
  updateTag('admin-payments')
  updateTag('admin-revenue')
  if (repairInfo?.technician_id) {
    updateTag(`technician-repairs:${repairInfo.technician_id}`)
    updateTag(`technician-payments:${repairInfo.technician_id}`)
  }
  revalidateNotificationTags([profile.user_id, repairInfo?.technician_id])

  return {
    success: true,
    message: `Refund request submitted for PHP ${refundableAmountPhp.toLocaleString('en-PH', { minimumFractionDigits: 2 })} (PHP ${serviceFeePhp.toLocaleString('en-PH', { minimumFractionDigits: 2 })} non-refundable service fee retained).`,
    data: { refundableAmountPhp, serviceFeePhp },
  }
}
