import 'server-only'
import { revalidatePath, revalidateTag, updateTag } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { retrievePayMongoCheckoutSession } from '@/lib/paymongo'
import { formatAppError, logServerError } from '@/lib/errors'

import type { PaymentType } from '@/lib/constants'

export type CheckoutSessionKind = 'booking_deposit' | 'ticket_balance'

export interface CheckoutPaymentRecord {
  payment_id: string
  payment_type: PaymentType
  ticket_id: string
  amount_php: number
  paymongo_checkout_id: string | null
  paymongo_payment_id: string | null
  checkout_url: string | null
  payment_status: string
  repair: {
    customer_id: string
    technician_id: string | null
    status: string
  } | null
}

export type FinalizePayMongoOutcome =
  | {
      finalized: true
      alreadyFinalized: boolean
      kind: CheckoutSessionKind
      ticketId: string
      paymentId: string | null
      amountPhp: number
    }
  | {
      finalized: false
      kind: CheckoutSessionKind | null
      reason: string
    }

function expireTag(tag: string) {
  try {
    updateTag(tag)
  } catch {
    revalidateTag(tag, { expire: 0 })
  }
}

export function revalidatePaymentPortalTags(
  customerId?: string | null,
  technicianId?: string | null
) {
  expireTag(customerId ? `customer-appliances:${customerId}` : 'customer-appliances')
  expireTag(customerId ? `customer-repairs:${customerId}` : 'customer-repairs')
  expireTag(customerId ? `customer-appointments:${customerId}` : 'customer-appointments')
  expireTag(customerId ? `customer-payments:${customerId}` : 'customer-payments')
  expireTag(customerId ? `notifications:${customerId}` : 'notifications')
  expireTag(technicianId ? `technician-repairs:${technicianId}` : 'technician-repairs')
  expireTag(technicianId ? `technician-appointments:${technicianId}` : 'technician-appointments')
  expireTag(technicianId ? `technician-payments:${technicianId}` : 'technician-payments')
  if (technicianId) {
    expireTag(`notifications:${technicianId}`)
  }
  expireTag('admin-repairs')
  expireTag('admin-appointments')
  expireTag('admin-payments')
  expireTag('admin-revenue')
  expireTag('notifications')
  try {
    revalidatePath('/admin', 'layout')
  } catch {
    // ignore if called outside request context
  }
}

export async function finalizePayMongoCheckoutSession(options: {
  sessionId?: string | null
  paymongoCheckoutId?: string | null
  expectedCustomerId?: string | null
}): Promise<FinalizePayMongoOutcome> {
  const admin = createAdminClient()

  let query = admin
    .from('payments')
    .select(
      'payment_id, payment_type, ticket_id, amount_php, paymongo_checkout_id, paymongo_payment_id, checkout_url, payment_status, repair!inner(customer_id, technician_id, status)'
    )

  if (options.sessionId) {
    query = query.eq('payment_id', options.sessionId)
  } else if (options.paymongoCheckoutId) {
    query = query.eq('paymongo_checkout_id', options.paymongoCheckoutId)
  } else {
    return { finalized: false, kind: null, reason: 'Missing PayMongo checkout identifier.' }
  }

  const { data: rowData, error: fetchError } = await query.maybeSingle()
  if (fetchError || !rowData) {
    return { finalized: false, kind: null, reason: 'Payment checkout record not found.' }
  }

  const rawRow = rowData as unknown as Omit<CheckoutPaymentRecord, 'repair'> & {
    repair: CheckoutPaymentRecord['repair'] | Array<NonNullable<CheckoutPaymentRecord['repair']>>
  }
  const repairInfo = Array.isArray(rawRow.repair) ? (rawRow.repair[0] ?? null) : rawRow.repair
  const payment: CheckoutPaymentRecord = { ...rawRow, repair: repairInfo }

  const sessionKind: CheckoutSessionKind =
    payment.payment_type === 'balance' ? 'ticket_balance' : 'booking_deposit'
  const customerId = repairInfo?.customer_id ?? null

  if (options.expectedCustomerId && customerId !== options.expectedCustomerId) {
    return { finalized: false, kind: sessionKind, reason: 'Unauthorized payment session.' }
  }

  if (
    payment.payment_status === 'verified' &&
    payment.ticket_id &&
    (sessionKind !== 'booking_deposit' || repairInfo?.status !== 'awaiting_deposit')
  ) {
    return {
      finalized: true,
      alreadyFinalized: true,
      kind: sessionKind,
      ticketId: payment.ticket_id,
      paymentId: payment.payment_id,
      amountPhp: Number(payment.amount_php),
    }
  }

  if (!payment.paymongo_checkout_id) {
    return { finalized: false, kind: sessionKind, reason: 'Missing PayMongo checkout reference.' }
  }

  let pmSession = await retrievePayMongoCheckoutSession(payment.paymongo_checkout_id)
  let isPaid =
    Boolean(pmSession.paidPayment) || pmSession.paymentIntentStatus === 'succeeded'

  if (!isPaid) {
    await new Promise((resolve) => setTimeout(resolve, 800))
    pmSession = await retrievePayMongoCheckoutSession(payment.paymongo_checkout_id)
    isPaid = Boolean(pmSession.paidPayment) || pmSession.paymentIntentStatus === 'succeeded'
  }

  if (!isPaid) {
    return {
      finalized: false,
      kind: sessionKind,
      reason: 'PayMongo has not confirmed this payment yet.',
    }
  }

  const paymongoPaymentId = pmSession.paidPayment?.id || pmSession.id
  const paymentMethod = pmSession.paidPayment?.paymentMethod ?? 'Credit / Debit Card'
  const paidAmountPhp = pmSession.paidPayment?.amountPhp ?? Number(payment.amount_php)

  if (sessionKind === 'booking_deposit') {
    const { data, error } = await admin.rpc('rpc_finalize_paid_booking_checkout', {
      p_payment_id: payment.payment_id,
      p_paymongo_payment_id: paymongoPaymentId,
      p_payment_method: paymentMethod,
    })

    if (error) {
      await logServerError({
        source: 'finalizePayMongoCheckoutSession.booking_deposit',
        error,
        userId: customerId,
        context: { paymentId: payment.payment_id },
      })
      return { finalized: false, kind: 'booking_deposit', reason: formatAppError(error) }
    }

    const row = Array.isArray(data) ? data[0] : data
    revalidatePaymentPortalTags(customerId)
    return {
      finalized: true,
      alreadyFinalized: Boolean(row?.already_finalized),
      kind: 'booking_deposit',
      ticketId: String(row?.ticket_id ?? payment.ticket_id ?? ''),
      paymentId: row?.payment_id ? String(row.payment_id) : payment.payment_id,
      amountPhp: paidAmountPhp,
    }
  }

  const { data, error } = await admin.rpc('rpc_finalize_ticket_payment_checkout', {
    p_payment_id: payment.payment_id,
    p_paymongo_payment_id: paymongoPaymentId,
    p_payment_method: paymentMethod,
    p_paid_amount_php: paidAmountPhp,
  })

  if (error) {
    await logServerError({
      source: 'finalizePayMongoCheckoutSession.ticket_balance',
      error,
      userId: customerId,
      context: { paymentId: payment.payment_id, ticketId: payment.ticket_id },
    })
    return { finalized: false, kind: 'ticket_balance', reason: formatAppError(error) }
  }

  const row = Array.isArray(data) ? data[0] : data
  const technicianId: string | null = repairInfo?.technician_id ?? null
  const resolvedTicketId = String(row?.ticket_id ?? payment.ticket_id ?? '')
  revalidatePaymentPortalTags(customerId, technicianId)
  return {
    finalized: true,
    alreadyFinalized: Boolean(row?.already_finalized),
    kind: 'ticket_balance',
    ticketId: resolvedTicketId,
    paymentId: row?.payment_id ? String(row.payment_id) : payment.payment_id,
    amountPhp: paidAmountPhp,
  }
}

export async function cleanupUnpaidBookingCheckout(options: {
  sessionId: string
  expectedCustomerId?: string | null
}): Promise<{ cleaned: boolean; finalized: boolean; ticketId?: string }> {
  const admin = createAdminClient()

  const { data: rowData } = await admin
    .from('payments')
    .select(
      'payment_id, payment_type, ticket_id, paymongo_checkout_id, payment_status, repair!inner(customer_id, status)'
    )
    .eq('payment_id', options.sessionId)
    .maybeSingle()

  if (!rowData) {
    return { cleaned: false, finalized: false }
  }

  const repairRel = (
    rowData as unknown as {
      repair:
        | { customer_id: string; status: string }
        | Array<{ customer_id: string; status: string }>
    }
  ).repair
  const repairInfo = Array.isArray(repairRel) ? (repairRel[0] ?? null) : repairRel

  if (!repairInfo || (options.expectedCustomerId && repairInfo.customer_id !== options.expectedCustomerId)) {
    return { cleaned: false, finalized: false }
  }

  if (rowData.payment_type === 'balance' || repairInfo.status !== 'awaiting_deposit') {
    return {
      cleaned: false,
      finalized: repairInfo.status !== 'awaiting_deposit',
      ticketId: rowData.ticket_id,
    }
  }

  if (rowData.paymongo_checkout_id) {
    try {
      const pmSession = await retrievePayMongoCheckoutSession(rowData.paymongo_checkout_id)
      if (pmSession.paidPayment || pmSession.paymentIntentStatus === 'succeeded') {
        const finalized = await finalizePayMongoCheckoutSession({
          sessionId: rowData.payment_id,
          expectedCustomerId: options.expectedCustomerId,
        })
        if (finalized.finalized) {
          return { cleaned: false, finalized: true, ticketId: finalized.ticketId }
        }
      }
    } catch {
      // Proceed to delete unpaid draft if PayMongo session is unreachable/expired
    }
  }

  const { data: deleted } = await admin.rpc('rpc_cleanup_unpaid_booking_checkout', {
    p_payment_id: rowData.payment_id,
  })

  if (deleted) {
    revalidatePaymentPortalTags(repairInfo.customer_id)
  }

  return { cleaned: Boolean(deleted), finalized: false }
}
