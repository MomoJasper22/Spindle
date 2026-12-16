import { TIME_SLOTS } from '@/lib/constants'
import { getManilaTodayISO } from '@/lib/formatters'
import { getTicketPaymentSummary, type TicketPaymentSummary } from '@/lib/payments'
import { PRIORITY_WEIGHT } from '@/lib/priority'
import type {
  PaymentDetailView,
  RepairDetailView,
} from '@/types/database'

export interface TechnicianJobItem {
  ticket: RepairDetailView
  payments: PaymentDetailView[]
  paymentSummary: TicketPaymentSummary
  visitDate: string
  timeSlotOrder: number
  isToday: boolean
  isActive: boolean
  needsPayment: boolean
}

function getSlotOrder(slot?: string | null): number {
  if (!slot) return TIME_SLOTS.length
  const index = (TIME_SLOTS as readonly string[]).indexOf(slot)
  return index === -1 ? TIME_SLOTS.length : index
}

export function buildTechnicianJobItems(
  repairs: RepairDetailView[],
  payments: PaymentDetailView[],
  todayISO = getManilaTodayISO()
): TechnicianJobItem[] {
  const paymentsByTicket = new Map<string, PaymentDetailView[]>()
  for (const pay of payments) {
    if (!pay.ticket_id) continue
    const existing = paymentsByTicket.get(pay.ticket_id)
    if (existing) {
      existing.push(pay)
    } else {
      paymentsByTicket.set(pay.ticket_id, [pay])
    }
  }

  return repairs
    .map((ticket) => {
      const ticketPayments = paymentsByTicket.get(ticket.ticket_id) ?? []
      const paymentSummary = getTicketPaymentSummary(ticket)
      const visitDate = ticket.scheduled_date
      const isActive = !['completed', 'cancelled'].includes(ticket.status)
      const isToday = isActive && visitDate === todayISO
      const needsPayment =
        isActive &&
        (ticket.status === 'awaiting_payment' ||
          (paymentSummary.hasFinalBill && paymentSummary.payableRemaining > 0))

      return {
        ticket,
        payments: ticketPayments,
        paymentSummary,
        visitDate,
        timeSlotOrder: getSlotOrder(ticket.time_slot),
        isToday,
        isActive,
        needsPayment,
      }
    })
    .sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1
      if (a.isToday !== b.isToday) return a.isToday ? -1 : 1
      if (a.isActive) {
        const prioDiff =
          (PRIORITY_WEIGHT[b.ticket.priority] ?? 0) - (PRIORITY_WEIGHT[a.ticket.priority] ?? 0)
        if (prioDiff !== 0) return prioDiff
      }
      if (a.visitDate !== b.visitDate) {
        return a.isActive
          ? a.visitDate.localeCompare(b.visitDate)
          : b.visitDate.localeCompare(a.visitDate)
      }
      if (a.timeSlotOrder !== b.timeSlotOrder) {
        return a.timeSlotOrder - b.timeSlotOrder
      }
      return b.ticket.created_at.localeCompare(a.ticket.created_at)
    })
}
