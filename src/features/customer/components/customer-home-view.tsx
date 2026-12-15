import Link from 'next/link'
import {
  ArrowRight,
  CalendarCheck,
  CreditCard,
  Laptop,
  MapPin,
  Plus,
  UserCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ApplianceIcon } from '@/components/shared/appliance-icons'
import { StatusBadge } from '@/components/shared/status-badge'
import { getApplianceDisplayName } from '@/lib/constants'
import { formatManilaDate, formatPHP } from '@/lib/formatters'
import { getTicketPaymentSummary } from '@/lib/payments'
import type {
  AppointmentDetailView,
  CustomerApplianceRow,
  PaymentDetailView,
  RepairDetailView,
} from '@/types/database'

interface CustomerHomeViewProps {
  firstName: string
  appliances: CustomerApplianceRow[]
  repairs: RepairDetailView[]
  appointments: AppointmentDetailView[]
  payments: PaymentDetailView[]
}

export function CustomerHomeView({
  firstName,
  appliances,
  repairs,
  appointments,
  payments,
}: CustomerHomeViewProps) {
  const activeAppliances = appliances.filter((a) => a.registration_status !== 'cancelled')
  const activeBookings = repairs
    .filter((r) => !['awaiting_deposit', 'completed', 'cancelled'].includes(r.status))
    .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date))
  const nextBooking = activeBookings[0] ?? null
  const nextAppointment = nextBooking
    ? appointments.find((a) => a.ticket_id === nextBooking.ticket_id) ?? null
    : null

  const payableBookings = activeBookings.filter((r) => getTicketPaymentSummary(r).canAcceptOnlinePayment)
  const openBalancePhp = payableBookings.reduce((sum, r) => {
    return sum + getTicketPaymentSummary(r).payableRemaining
  }, 0)

  const totalPaidPhp = payments
    .filter((p) => ['verified', 'refund_requested', 'refunded'].includes(p.payment_status))
    .reduce(
      (sum, p) =>
        sum +
        Number(p.amount_php) -
        (p.payment_status === 'refunded' ? Number(p.refund_amount_php ?? 0) : 0),
      0
    )

  return (
    <div className="space-y-6">
      {/* Greeting */}
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Magandang araw, {firstName}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Here is a quick look at your home visits, appliances, and payments.
        </p>
      </div>

      {/* Next Upcoming Visit Highlight */}
      {nextBooking ? (
        <div className="overflow-hidden rounded-2xl border-2 border-[#141B29] bg-card shadow-[0_14px_30px_-12px_rgba(20,27,41,0.16),0_4px_10px_rgba(20,27,41,0.05)]">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#141B29] px-5 py-3.5 text-[#F8F7F4]">
            <span className="font-heading text-sm font-semibold">Next Scheduled Visit</span>
            <div className="flex items-center gap-1.5">
              {(nextBooking.priority === 'urgent' || nextBooking.priority === 'high') && (
                <StatusBadge status={nextBooking.priority} audience="customer" showIcon={false} />
              )}
              <StatusBadge status={nextBooking.status} audience="customer" />
            </div>
          </div>

          <div className="grid gap-4 p-5 sm:grid-cols-3 sm:items-center">
            <div className="flex items-start gap-3.5">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-border bg-primary-tint/45">
                <ApplianceIcon
                  icon={nextBooking.appliance_icon}
                  category={nextBooking.appliance_category}
                  className="h-10 w-10"
                />
              </div>
              <div className="min-w-0 space-y-1">
                <p className="font-heading text-lg font-bold text-foreground">
                  {getApplianceDisplayName(nextBooking)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {nextBooking.appliance_name?.trim()
                    ? `${nextBooking.appliance_brand} ${nextBooking.appliance_category} · ${nextBooking.appliance_model_number}`
                    : `Model ${nextBooking.appliance_model_number}`}
                </p>
                <p className="text-sm text-muted-foreground line-clamp-2">
                  {nextBooking.issue_description}
                </p>
              </div>
            </div>

            <div className="space-y-1.5 text-sm">
              <p className="flex items-center gap-2 font-semibold text-foreground">
                <CalendarCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  {formatManilaDate(nextBooking.scheduled_date)}
                  {nextAppointment ? ` · ${nextAppointment.time_slot}` : ''}
                </span>
              </p>
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <UserCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  {nextBooking.technician_first_name
                    ? `Technician: ${nextBooking.technician_first_name} ${nextBooking.technician_last_name}`
                    : 'Assigning a technician soon'}
                </span>
              </p>
              {nextAppointment?.service_address && (
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="line-clamp-1">{nextAppointment.service_address}</span>
                </p>
              )}
            </div>

            <div className="flex sm:justify-end">
              <Button asChild className="w-full sm:w-auto">
                <Link href={`/customer/bookings/${nextBooking.ticket_id}`} prefetch={true}>
                  <span>View Details</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <Card className="bg-primary-tint/40 border-teal-200">
          <CardContent
            standalone
            className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="space-y-1">
              <h2 className="font-heading text-lg font-bold text-foreground">
                No home visits booked right now
              </h2>
              <p className="text-sm text-muted-foreground">
                {activeAppliances.length > 0
                  ? 'Pick an appliance and a 2-hour window whenever you need cleaning or repair.'
                  : 'Start by saving an appliance (like your aircon or fridge), then pick a 2-hour visit window.'}
              </p>
            </div>
            <Button asChild className="w-full sm:w-auto shrink-0">
              <Link href={activeAppliances.length > 0 ? '/customer/bookings?book=1' : '/customer/appliances?add=1'}>
                {activeAppliances.length === 0 && <Plus className="h-4 w-4" aria-hidden="true" />}
                <span>{activeAppliances.length > 0 ? 'Schedule a Visit' : 'Add Your First Appliance'}</span>
                {activeAppliances.length > 0 && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Balance Due Card (Transferred above Summary Cards) */}
      <Card className={openBalancePhp > 0 ? 'border-amber-200 bg-amber-50/40' : undefined}>
        <CardContent
          standalone
          className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Balance Due
            </p>
            <p className="font-heading text-3xl font-bold tabular-nums text-foreground">
              {formatPHP(openBalancePhp)}
            </p>
            <p className="text-xs text-muted-foreground">
              {openBalancePhp > 0
                ? `${payableBookings.length} booking${payableBookings.length === 1 ? '' : 's'} with remaining balance ready to settle.`
                : 'No unpaid balances across your active bookings.'}
            </p>
          </div>
          <Button asChild variant={openBalancePhp > 0 ? 'default' : 'outline'} className="w-full sm:w-auto shrink-0">
            <Link href="/customer/payments" prefetch={true}>
              <CreditCard className="h-4 w-4" aria-hidden="true" />
              <span>{openBalancePhp > 0 ? 'Pay Remaining Balance' : 'View Billing & Receipts'}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      {/* 3 Simple Navigation Summary Cards */}
      <div className="grid gap-3.5 sm:grid-cols-3">
        <Link
          href="/customer/appliances"
          prefetch={true}
          className="group rounded-2xl border border-border bg-card p-5 shadow-2xs transition-colors hover:border-primary/50"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-muted-foreground">Appliances</span>
            <Laptop className="h-5 w-5 text-primary" aria-hidden="true" />
          </div>
          <p className="mt-2 font-heading text-2xl font-bold text-foreground tabular-nums">
            {activeAppliances.length}
          </p>
          <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary group-hover:underline">
            <span>Manage appliances</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </p>
        </Link>

        <Link
          href="/customer/bookings"
          prefetch={true}
          className="group rounded-2xl border border-border bg-card p-5 shadow-2xs transition-colors hover:border-primary/50"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-muted-foreground">Active Bookings</span>
            <CalendarCheck className="h-5 w-5 text-primary" aria-hidden="true" />
          </div>
          <p className="mt-2 font-heading text-2xl font-bold text-foreground tabular-nums">
            {activeBookings.length}
          </p>
          <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary group-hover:underline">
            <span>See all visits</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </p>
        </Link>

        <Link
          href="/customer/payments"
          prefetch={true}
          className="group rounded-2xl border border-border bg-card p-5 shadow-2xs transition-colors hover:border-primary/50"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-muted-foreground">Total Paid</span>
            <CreditCard className="h-5 w-5 text-primary" aria-hidden="true" />
          </div>
          <p className="mt-2 font-heading text-2xl font-bold text-foreground tabular-nums">
            {formatPHP(totalPaidPhp)}
          </p>
          <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary group-hover:underline">
            <span>View payments</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </p>
        </Link>
      </div>
    </div>
  )
}
