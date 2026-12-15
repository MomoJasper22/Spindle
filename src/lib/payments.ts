import { getServiceBookingFeePhp } from '@/lib/constants'
import type { RepairDetailView } from '@/types/database'

export interface TicketPaymentSummary {
  targetTotal: number
  serviceFeePhp: number
  verifiedPaid: number
  pendingPaid: number
  refundRequestedPhp: number
  refundedPhp: number
  netPaidPhp: number
  remainingBalance: number
  payableRemaining: number
  refundableRemainingPhp: number
  hasFinalBill: boolean
  isSettled: boolean
  isCoveredByPending: boolean
  isOverpaid: boolean
  canAcceptOnlinePayment: boolean
  canCollectBalance: boolean
  canRecordFieldPayment: boolean
  canRequestRefund: boolean
  hasRefundPending: boolean
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Computes consistent PHP payment, non-refundable service fee, and refund balances
 * across Customer, Technician, and Admin portals.
 */
export function getTicketPaymentSummary(
  ticket: Pick<
    RepairDetailView,
    | 'status'
    | 'service_type'
    | 'estimated_cost_php'
    | 'final_cost_php'
    | 'service_fee_php'
    | 'verified_paid_php'
    | 'pending_paid_php'
    | 'refund_requested_php'
    | 'refunded_php'
  >
): TicketPaymentSummary {
  const hasFinalBill =
    ticket.final_cost_php !== null &&
    ticket.final_cost_php !== undefined &&
    Number(ticket.final_cost_php) > 0
  const targetTotal = roundCurrency(Number(ticket.final_cost_php ?? ticket.estimated_cost_php ?? 0))
  const serviceFeePhp = roundCurrency(
    Number(ticket.service_fee_php ?? 0) > 0
      ? Number(ticket.service_fee_php)
      : getServiceBookingFeePhp(ticket.service_type)
  )
  const verifiedPaid = roundCurrency(Number(ticket.verified_paid_php ?? 0))
  const pendingPaid = roundCurrency(Number(ticket.pending_paid_php ?? 0))
  const refundRequestedPhp = roundCurrency(Number(ticket.refund_requested_php ?? 0))
  const refundedPhp = roundCurrency(Number(ticket.refunded_php ?? 0))
  const netPaidPhp = roundCurrency(Math.max(0, verifiedPaid - refundedPhp))

  const remainingBalance = roundCurrency(Math.max(0, targetTotal - verifiedPaid))
  const payableRemaining = roundCurrency(Math.max(0, targetTotal - verifiedPaid - pendingPaid))
  const refundableRemainingPhp = roundCurrency(
    Math.max(0, verifiedPaid - serviceFeePhp - refundedPhp)
  )

  const isSettled = targetTotal > 0 && verifiedPaid >= targetTotal
  const isCoveredByPending = !isSettled && targetTotal > 0 && verifiedPaid + pendingPaid >= targetTotal
  const isOverpaid = targetTotal > 0 && roundCurrency(verifiedPaid + pendingPaid) > targetTotal

  const isTicketActive =
    ticket.status !== 'awaiting_deposit' &&
    ticket.status !== 'cancelled' &&
    ticket.status !== 'completed'
  const canAcceptOnlinePayment = isTicketActive && hasFinalBill && payableRemaining > 0
  const canCollectBalance = isTicketActive && hasFinalBill && payableRemaining > 0
  const canRecordFieldPayment =
    isTicketActive && (hasFinalBill || targetTotal > 0 ? payableRemaining > 0 : true)
  const hasRefundPending = refundRequestedPhp > 0
  const canRequestRefund =
    ticket.status === 'cancelled' &&
    refundableRemainingPhp > 0 &&
    !hasRefundPending &&
    refundedPhp === 0

  return {
    targetTotal,
    serviceFeePhp,
    verifiedPaid,
    pendingPaid,
    refundRequestedPhp,
    refundedPhp,
    netPaidPhp,
    remainingBalance,
    payableRemaining,
    refundableRemainingPhp,
    hasFinalBill,
    isSettled,
    isCoveredByPending,
    isOverpaid,
    canAcceptOnlinePayment,
    canCollectBalance,
    canRecordFieldPayment,
    canRequestRefund,
    hasRefundPending,
  }
}
