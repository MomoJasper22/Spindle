import 'server-only'
import { revalidatePath, revalidateTag, updateTag } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { retrievePayMongoCheckoutSession } from '@/lib/paymongo'
import { formatAppError, logServerError } from '@/lib/errors'

export type CheckoutSessionKind = 'booking_deposit' | 'ticket_balance'

export interface CheckoutSessionRecord {
  session_id: string
  session_kind: CheckoutSessionKind
  customer_id: string
  ticket_id: string | null
  amount_php: number
  paymongo_checkout_id: string
  paymongo_payment_id: string | null
  checkout_url: string
  status: 'awaiting_payment' | 'completed' | 'cancelled' | 'expired'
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
    // Route handlers (/api/paymongo/callback, /api/paymongo/webhook) cannot call updateTag;
    // revalidateTag with { expire: 0 } purges the cache tag immediately without throwing.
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
    .from('payment_checkout_sessions')
    .select(
      'session_id, session_kind, customer_id, ticket_id, amount_php, paymongo_checkout_id, paymongo_payment_id, checkout_url, status'
    )

  if (options.sessionId) {
    query = query.eq('session_id', options.sessionId)
  } else if (options.paymongoCheckoutId) {
    query = query.eq('paymongo_checkout_id', options.paymongoCheckoutId)
  } else {
    return { finalized: false, kind: null, reason: 'Missing PayMongo checkout identifier.' }
  }

  const { data: sessionRow, error: fetchError } = await query.maybeSingle()
  if (fetchError || !sessionRow) {
    return { finalized: false, kind: null, reason: 'Payment session not found.' }
  }

  const session = sessionRow as CheckoutSessionRecord

  if (options.expectedCustomerId && session.customer_id !== options.expectedCustomerId) {
    return { finalized: false, kind: session.session_kind, reason: 'Unauthorized payment session.' }
  }

  if (session.status === 'completed' && session.ticket_id) {
    return {
      finalized: true,
      alreadyFinalized: true,
      kind: session.session_kind,
      ticketId: session.ticket_id,
      paymentId: session.paymongo_payment_id,
      amountPhp: Number(session.amount_php),
    }
  }

  let pmSession = await retrievePayMongoCheckoutSession(session.paymongo_checkout_id)
  let isPaid =
    Boolean(pmSession.paidPayment) || pmSession.paymentIntentStatus === 'succeeded'

  if (!isPaid) {
    // Brief retry in case PayMongo's checkout redirect races ahead of payment settlement
    await new Promise((resolve) => setTimeout(resolve, 800))
    pmSession = await retrievePayMongoCheckoutSession(session.paymongo_checkout_id)
    isPaid = Boolean(pmSession.paidPayment) || pmSession.paymentIntentStatus === 'succeeded'
  }

  if (!isPaid) {
    return {
      finalized: false,
      kind: session.session_kind,
      reason: 'PayMongo has not confirmed this payment yet.',
    }
  }

  const paymongoPaymentId = pmSession.paidPayment?.id || pmSession.id
  const paymentMethod = pmSession.paidPayment?.paymentMethod ?? 'Credit / Debit Card'
  const paidAmountPhp = pmSession.paidPayment?.amountPhp ?? Number(session.amount_php)

  if (session.session_kind === 'booking_deposit') {
    const { data, error } = await admin.rpc('rpc_finalize_paid_booking_checkout', {
      p_session_id: session.session_id,
      p_paymongo_payment_id: paymongoPaymentId,
      p_payment_method: paymentMethod,
    })

    if (error) {
      await logServerError({
        source: 'finalizePayMongoCheckoutSession.booking_deposit',
        error,
        userId: session.customer_id,
        context: { sessionId: session.session_id },
      })
      return { finalized: false, kind: session.session_kind, reason: formatAppError(error) }
    }

    const row = Array.isArray(data) ? data[0] : data
    revalidatePaymentPortalTags(session.customer_id)
    return {
      finalized: true,
      alreadyFinalized: Boolean(row?.already_finalized),
      kind: 'booking_deposit',
      ticketId: String(row?.ticket_id ?? ''),
      paymentId: row?.payment_id ? String(row.payment_id) : null,
      amountPhp: paidAmountPhp,
    }
  }

  const { data, error } = await admin.rpc('rpc_finalize_ticket_payment_checkout', {
    p_session_id: session.session_id,
    p_paymongo_payment_id: paymongoPaymentId,
    p_payment_method: paymentMethod,
    p_paid_amount_php: paidAmountPhp,
  })

  if (error) {
    await logServerError({
      source: 'finalizePayMongoCheckoutSession.ticket_balance',
      error,
      userId: session.customer_id,
      context: { sessionId: session.session_id, ticketId: session.ticket_id },
    })
    return { finalized: false, kind: session.session_kind, reason: formatAppError(error) }
  }

  const row = Array.isArray(data) ? data[0] : data
  let technicianId: string | null = null
  const resolvedTicketId = String(row?.ticket_id ?? session.ticket_id ?? '')
  if (resolvedTicketId) {
    const { data: repairRow } = await admin
      .from('repair')
      .select('technician_id')
      .eq('ticket_id', resolvedTicketId)
      .maybeSingle()
    technicianId = (repairRow?.technician_id as string | null | undefined) ?? null
  }
  revalidatePaymentPortalTags(session.customer_id, technicianId)
  return {
    finalized: true,
    alreadyFinalized: Boolean(row?.already_finalized),
    kind: 'ticket_balance',
    ticketId: String(row?.ticket_id ?? session.ticket_id ?? ''),
    paymentId: row?.payment_id ? String(row.payment_id) : null,
    amountPhp: paidAmountPhp,
  }
}
