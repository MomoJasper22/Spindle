'use client'

import * as React from 'react'
import Link from 'next/link'
import { useForm, Controller, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  Loader2,
  Receipt,
  RotateCcw,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ApplianceIcon } from '@/components/shared/appliance-icons'
import { EmptyState } from '@/components/shared/empty-state'
import { FormBanner } from '@/components/shared/form-banner'
import { ScrollableList } from '@/components/shared/scrollable-list'
import { StatusBadge } from '@/components/shared/status-badge'
import { SERVICE_FEE_LABEL, SERVICE_TYPES, getApplianceDisplayName } from '@/lib/constants'
import { formatManilaDate, formatPHP } from '@/lib/formatters'
import { getTicketPaymentSummary } from '@/lib/payments'
import { cn } from '@/lib/utils'
import type { PaymentDetailView, RepairDetailView } from '@/types/database'
import {
  createTicketPaymentCheckoutAction,
  customerRequestRefundAction,
} from '../actions/customer-actions'
import { customerPaymentSchema, type CustomerPaymentInput } from '../schemas/customer-schemas'
import { seedCustomerCache } from '../lib/customer-portal-cache'

interface PaymentsPanelProps {
  customerId?: string
  repairs: RepairDetailView[]
  payments: PaymentDetailView[]
  defaultTicketId?: string
  initialNotice?: { type: 'error' | 'success'; message: string } | null
}

type PaymentFilter = 'all' | 'due' | 'settled'

const SERVICE_LABEL_MAP = new Map<string, string>(
  SERVICE_TYPES.map((s) => [s.value, s.label])
)

export function PaymentsPanel({
  customerId,
  repairs,
  payments,
  defaultTicketId,
  initialNotice = null,
}: PaymentsPanelProps) {
  React.useEffect(() => {
    if (customerId) {
      seedCustomerCache({ customerId, repairs, payments })
    }
  }, [customerId, repairs, payments])

  const paymentsByTicket = React.useMemo(() => {
    const map = new Map<string, PaymentDetailView[]>()
    for (const payment of payments) {
      const list = map.get(payment.ticket_id)
      if (list) {
        list.push(payment)
      } else {
        map.set(payment.ticket_id, [payment])
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => b.created_at.localeCompare(a.created_at))
    }
    return map
  }, [payments])

  const unifiedBills = React.useMemo(() => {
    const visibleTickets = repairs.filter(
      (r) => r.status !== 'cancelled' || (paymentsByTicket.get(r.ticket_id)?.length ?? 0) > 0
    )

    return visibleTickets
      .map((ticket) => ({
        ticket,
        summary: getTicketPaymentSummary(ticket),
        ticketPayments: paymentsByTicket.get(ticket.ticket_id) ?? [],
      }))
      .sort((a, b) => {
        const rank = (item: typeof a) => {
          if (item.summary.canAcceptOnlinePayment) return 0
          if (item.ticket.status !== 'completed' && item.ticket.status !== 'cancelled') return 1
          return 2
        }
        const diff = rank(a) - rank(b)
        if (diff !== 0) return diff
        return b.ticket.created_at.localeCompare(a.ticket.created_at)
      })
  }, [repairs, paymentsByTicket])

  const payableTickets = React.useMemo(
    () => unifiedBills.filter((b) => b.summary.canAcceptOnlinePayment).map((b) => b.ticket),
    [unifiedBills]
  )

  const settledBillsCount = React.useMemo(
    () => unifiedBills.filter((b) => b.summary.isSettled).length,
    [unifiedBills]
  )

  const totalDuePhp = React.useMemo(
    () =>
      unifiedBills.reduce(
        (sum, b) => sum + (b.summary.canAcceptOnlinePayment ? b.summary.payableRemaining : 0),
        0
      ),
    [unifiedBills]
  )

  const verifiedPayments = React.useMemo(
    () =>
      payments.filter((p) =>
        ['verified', 'refund_requested', 'refunded'].includes(p.payment_status)
      ),
    [payments]
  )

  const totalVerifiedPhp = React.useMemo(
    () =>
      verifiedPayments.reduce(
        (sum, p) =>
          sum +
          Number(p.amount_php) -
          (p.payment_status === 'refunded' ? Number(p.refund_amount_php ?? 0) : 0),
        0
      ),
    [verifiedPayments]
  )

  const totalPendingPhp = React.useMemo(
    () =>
      payments
        .filter((p) => p.payment_status === 'pending_verification')
        .reduce((sum, p) => sum + Number(p.amount_php), 0),
    [payments]
  )

  const preselected = defaultTicketId
    ? payableTickets.find((t) => t.ticket_id === defaultTicketId)
    : undefined

  const initialPayable = preselected
    ? getTicketPaymentSummary(preselected).payableRemaining
    : payableTickets[0]
      ? getTicketPaymentSummary(payableTickets[0]).payableRemaining
      : 0

  const [filter, setFilter] = React.useState<PaymentFilter>('all')
  const [dialogOpen, setDialogOpen] = React.useState(Boolean(preselected))
  const [refundTarget, setRefundTarget] = React.useState<RepairDetailView | null>(null)
  const [refundReason, setRefundReason] = React.useState('')
  const [expandedReceiptId, setExpandedReceiptId] = React.useState<string | null>(null)
  const [feedback, setFeedback] = React.useState<{ type: 'error' | 'success'; message: string } | null>(
    initialNotice
  )
  const [isRedirecting, setIsRedirecting] = React.useState(false)
  const [isPending, startTransition] = React.useTransition()

  const filteredBills = React.useMemo(() => {
    if (filter === 'due') return unifiedBills.filter((b) => b.summary.canAcceptOnlinePayment)
    if (filter === 'settled') return unifiedBills.filter((b) => b.summary.isSettled)
    return unifiedBills
  }, [filter, unifiedBills])

  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<CustomerPaymentInput>({
    resolver: zodResolver(customerPaymentSchema),
    mode: 'onBlur',
    defaultValues: {
      ticket_id: preselected?.ticket_id ?? payableTickets[0]?.ticket_id ?? '',
      amount_php: initialPayable,
      remarks: '',
    },
  })

  const selectedTicketId = useWatch({ control, name: 'ticket_id' })
  const selectedTicket = payableTickets.find((t) => t.ticket_id === selectedTicketId) ?? payableTickets[0]
  const selectedMaxPayable = selectedTicket
    ? getTicketPaymentSummary(selectedTicket).payableRemaining
    : 0

  function openPaymentDialog(ticket?: RepairDetailView) {
    const target = ticket ?? payableTickets[0]
    if (!target) return
    const summary = getTicketPaymentSummary(target)
    if (!summary.canAcceptOnlinePayment) return

    reset({
      ticket_id: target.ticket_id,
      amount_php: summary.payableRemaining,
      remarks: '',
    })
    setFeedback(null)
    setDialogOpen(true)
  }

  function onSubmit(values: CustomerPaymentInput) {
    if (isRedirecting) return
    setFeedback(null)
    startTransition(async () => {
      const result = await createTicketPaymentCheckoutAction(values)
      if (result.success && result.data?.checkoutUrl) {
        setIsRedirecting(true)
        window.location.assign(result.data.checkoutUrl)
      } else if (!result.success) {
        setFeedback({ type: 'error', message: result.error })
      }
    })
  }

  function handleRefundSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!refundTarget) return
    setFeedback(null)
    startTransition(async () => {
      const result = await customerRequestRefundAction(refundTarget.ticket_id, refundReason)
      if (result.success) {
        setRefundTarget(null)
        setRefundReason('')
        setFeedback({ type: 'success', message: result.message })
      } else {
        setFeedback({ type: 'error', message: result.error })
      }
    })
  }

  return (
    <div className="space-y-5 md:flex md:h-[calc(100dvh-8.75rem)] md:min-h-[34rem] md:flex-col md:gap-4 md:space-y-0 md:overflow-hidden">
      {/* Header */}
      <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            My Payments
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Pay remaining balances with PayMongo, request eligible cancellation refunds, and view receipts.
          </p>
        </div>

        {payableTickets.length > 0 && (
          <Button onClick={() => openPaymentDialog()} size="sm" className="w-full sm:w-auto">
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            <span>Pay Balance ({formatPHP(totalDuePhp)})</span>
          </Button>
        )}
      </div>

      {feedback && !dialogOpen && !refundTarget && (
        <div className="shrink-0">
          <FormBanner type={feedback.type} message={feedback.message} />
        </div>
      )}

      {/* Full-width Net Total Paid Summary Strip (Balance Due card moved to Home) */}
      {unifiedBills.length > 0 && (
        <div className="shrink-0 rounded-2xl border border-border bg-card px-5 py-3.5 shadow-2xs flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Net Total Paid</p>
              <p className="font-heading text-xl font-bold tabular-nums text-emerald-700">
                {formatPHP(totalVerifiedPhp)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <span>
              <strong className="font-semibold text-foreground">{verifiedPayments.length}</strong>{' '}
              confirmed {verifiedPayments.length === 1 ? 'payment' : 'payments'}
            </span>
            {totalPendingPhp > 0 && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
                {formatPHP(totalPendingPhp)} confirming
              </span>
            )}
          </div>
        </div>
      )}

      {/* Unified Booking Bills & Receipts */}
      {unifiedBills.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No bills or payments yet"
          description="When you book a home visit, your bill summary and payment receipts will appear together here."
        />
      ) : (
        <section
          aria-labelledby="unified-payments-heading"
          className="space-y-3 md:flex md:min-h-0 md:flex-1 md:flex-col md:gap-3 md:space-y-0"
        >
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
            <h2 id="unified-payments-heading" className="font-heading text-base font-bold text-foreground sm:text-lg">
              Bills &amp; Receipts
            </h2>

            <div
              role="tablist"
              aria-label="Filter payments"
              className="inline-flex rounded-lg border border-border bg-muted/60 p-1 text-xs font-semibold"
            >
              {(
                [
                  { id: 'all', label: `All (${unifiedBills.length})` },
                  { id: 'due', label: `Needs Payment (${payableTickets.length})` },
                  { id: 'settled', label: `Paid in Full (${settledBillsCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    'rounded-md px-2.5 py-1 transition-colors',
                    filter === tab.id
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredBills.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title={filter === 'due' ? 'Nothing due right now' : 'No fully paid bookings yet'}
              description={
                filter === 'due'
                  ? 'You do not have any pending balances to pay.'
                  : 'Bookings marked paid in full will appear here.'
              }
            />
          ) : (
            <ScrollableList
              regionLabel="Booking bills and payment receipts"
              maxHeightClassName="max-h-[min(62dvh,34rem)] md:max-h-none md:flex-1 md:min-h-0"
              className="p-0.5 pr-1.5"
            >
              <div className="grid gap-3.5 lg:grid-cols-2">
                {filteredBills.map(({ ticket, summary, ticketPayments }) => {
                  const serviceLabel =
                    SERVICE_LABEL_MAP.get(ticket.service_type) ?? ticket.service_type
                  const isCancelled = ticket.status === 'cancelled'

                  return (
                    <Card
                      key={ticket.ticket_id}
                      className={cn(
                        'flex flex-col justify-between',
                        summary.canAcceptOnlinePayment && 'border-primary/40 shadow-xs'
                      )}
                    >
                      <CardHeader className="p-4 pb-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-primary-tint/40">
                              <ApplianceIcon
                                icon={ticket.appliance_icon}
                                category={ticket.appliance_category}
                                className="h-6 w-6"
                              />
                            </div>
                            <div className="min-w-0">
                              <CardTitle className="text-sm font-bold leading-snug">
                                {getApplianceDisplayName(ticket)}
                              </CardTitle>
                              <CardDescription className="mt-0.5 text-xs">
                                {ticket.appliance_name?.trim()
                                  ? `${ticket.appliance_brand} ${ticket.appliance_category} · `
                                  : ''}
                                {serviceLabel} &middot; {formatManilaDate(ticket.scheduled_date)}
                              </CardDescription>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <StatusBadge status={ticket.status} audience="customer" />
                            <Button
                              asChild
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs text-muted-foreground"
                            >
                              <Link href={`/customer/bookings/${ticket.ticket_id}`} prefetch={true}>
                                <span>Booking</span>
                                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                              </Link>
                            </Button>
                          </div>
                        </div>
                      </CardHeader>

                      <CardContent className="space-y-2.5 p-4 pt-0 text-xs sm:text-sm">
                        {/* Clean 3-number Bill Strip */}
                        <div className="grid grid-cols-3 gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs">
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              {summary.hasFinalBill ? 'Final bill' : 'Estimated total'}
                            </p>
                            <p className="mt-0.5 font-semibold tabular-nums text-foreground">
                              {summary.targetTotal > 0 ? formatPHP(summary.targetTotal) : 'Pending'}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-muted-foreground">Paid</p>
                            <p className="mt-0.5 font-semibold tabular-nums text-emerald-700">
                              {formatPHP(summary.verifiedPaid)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-muted-foreground">Balance</p>
                            <p
                              className={cn(
                                'mt-0.5 font-semibold tabular-nums',
                                summary.payableRemaining > 0 && !isCancelled
                                  ? 'text-primary'
                                  : 'text-foreground'
                              )}
                            >
                              {isCancelled ? '—' : formatPHP(summary.payableRemaining)}
                            </p>
                          </div>
                        </div>

                        <p className="text-[11px] text-muted-foreground">
                          {SERVICE_FEE_LABEL}: <span className="font-semibold text-foreground">{formatPHP(summary.serviceFeePhp)}</span>
                        </p>

                        {/* Status Guidance / Primary CTA */}
                        {summary.pendingPaid > 0 && (
                          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
                            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {formatPHP(summary.pendingPaid)} is being confirmed — no extra payment needed.
                            </span>
                          </p>
                        )}

                        {summary.refundedPhp > 0 ? (
                          <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                            <p className="font-semibold">
                              Refunded {formatPHP(summary.refundedPhp)}
                            </p>
                            <p className="mt-0.5 text-[11px]">
                              {formatPHP(summary.serviceFeePhp)} non-refundable service fee retained.
                            </p>
                          </div>
                        ) : summary.hasRefundPending ? (
                          <Badge variant="amber">
                            Refund requested ({formatPHP(summary.refundRequestedPhp)})
                          </Badge>
                        ) : summary.canRequestRefund ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="w-full border-amber-300 text-amber-900 hover:bg-amber-50"
                            onClick={() => {
                              setFeedback(null)
                              setRefundReason('')
                              setRefundTarget(ticket)
                            }}
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Request Refund ({formatPHP(summary.refundableRemainingPhp)})</span>
                          </Button>
                        ) : isCancelled && summary.verifiedPaid > 0 ? (
                          <p className="text-[11px] text-muted-foreground">
                            Cancelled — {formatPHP(summary.serviceFeePhp)} service fee is non-refundable.
                          </p>
                        ) : null}

                        {summary.canAcceptOnlinePayment ? (
                          <Button
                            type="button"
                            variant={ticket.status === 'awaiting_payment' ? 'default' : 'outline'}
                            size="sm"
                            className="w-full"
                            onClick={() => openPaymentDialog(ticket)}
                          >
                            <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Pay {formatPHP(summary.payableRemaining)} with PayMongo</span>
                          </Button>
                        ) : summary.isSettled ? (
                          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>Paid in full</span>
                          </div>
                        ) : summary.isCoveredByPending ? (
                          <Badge variant="amber">Payment confirmation in progress</Badge>
                        ) : !isCancelled && !summary.hasFinalBill && summary.verifiedPaid > 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Service fee paid. Final balance unlocks after technician inspection.
                          </p>
                        ) : null}

                        {/* Integrated Receipts for This Booking */}
                        {ticketPayments.length > 0 && (
                          <div className="border-t border-border/70 pt-2.5 space-y-1.5">
                            <p className="text-[11px] font-semibold text-muted-foreground">
                              Receipts ({ticketPayments.length})
                            </p>

                            <ul className="divide-y divide-dashed divide-border rounded-lg border border-border/70 bg-card">
                              {ticketPayments.map((pay) => {
                                const isExpanded = expandedReceiptId === pay.payment_id
                                const hasExtraNote = Boolean(
                                  pay.remarks || pay.installment_no || pay.reference_no
                                )

                                return (
                                  <li key={pay.payment_id} className="px-2.5 py-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                                        <span className="text-xs font-semibold tabular-nums text-foreground">
                                          {formatPHP(pay.amount_php)}
                                        </span>
                                        <StatusBadge
                                          status={pay.payment_status}
                                          audience="customer"
                                        />
                                        <span className="text-[11px] text-muted-foreground">
                                          {pay.payment_method} &middot;{' '}
                                          {formatManilaDate(pay.payment_date)}
                                        </span>
                                      </div>

                                      <button
                                        type="button"
                                        aria-expanded={isExpanded}
                                        onClick={() =>
                                          setExpandedReceiptId(
                                            isExpanded ? null : pay.payment_id
                                          )
                                        }
                                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                                      >
                                        <span>{isExpanded ? 'Hide' : 'Details'}</span>
                                        <ChevronDown
                                          className={cn(
                                            'h-3 w-3 transition-transform',
                                            isExpanded && 'rotate-180'
                                          )}
                                          aria-hidden="true"
                                        />
                                      </button>
                                    </div>

                                    {isExpanded && (
                                      <dl className="mt-2 grid gap-2 rounded-md bg-muted/50 p-2 text-[11px] sm:grid-cols-3">
                                        <div>
                                          <dt className="text-muted-foreground">Reference #</dt>
                                          <dd className="mt-0.5 font-mono font-medium text-foreground break-all">
                                            {pay.reference_no || 'Cash payment'}
                                          </dd>
                                        </div>
                                        <div>
                                          <dt className="text-muted-foreground">Receipt ID</dt>
                                          <dd className="mt-0.5 font-mono font-medium text-foreground">
                                            {pay.payment_id}
                                          </dd>
                                        </div>
                                        <div>
                                          <dt className="text-muted-foreground">Note</dt>
                                          <dd className="mt-0.5 text-foreground">
                                            {hasExtraNote
                                              ? pay.remarks ||
                                                (pay.installment_no
                                                  ? `Payment #${pay.installment_no}`
                                                  : 'None')
                                              : 'None'}
                                          </dd>
                                        </div>
                                      </dl>
                                    )}
                                  </li>
                                )
                              })}
                            </ul>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  )
                })}
              </div>
            </ScrollableList>
          )}
        </section>
      )}

      {/* PayMongo Balance Checkout Modal */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pay Remaining Balance via PayMongo</DialogTitle>
            <DialogDescription>
              Pay securely using GCash, Maya, QR Ph, or debit/credit card. Verified automatically once complete.
            </DialogDescription>
          </DialogHeader>

          {feedback && dialogOpen && <FormBanner type={feedback.type} message={feedback.message} />}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="pay-ticket">Which booking are you paying for?</Label>
              <Controller
                name="ticket_id"
                control={control}
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={(nextTicketId) => {
                      field.onChange(nextTicketId)
                      const target = payableTickets.find((t) => t.ticket_id === nextTicketId)
                      if (target) {
                        const summary = getTicketPaymentSummary(target)
                        setValue('amount_php', summary.payableRemaining, { shouldValidate: true })
                      }
                    }}
                  >
                    <SelectTrigger id="pay-ticket">
                      <SelectValue placeholder="Choose a booking" />
                    </SelectTrigger>
                    <SelectContent>
                      {payableTickets.map((t) => {
                        const s = getTicketPaymentSummary(t)
                        return (
                          <SelectItem key={t.ticket_id} value={t.ticket_id}>
                            {getApplianceDisplayName(t)} ({formatPHP(s.payableRemaining)} due)
                          </SelectItem>
                        )
                      })}
                    </SelectContent>
                  </Select>
                )}
              />
              {errors.ticket_id && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {errors.ticket_id.message}
                </p>
              )}
            </div>

            <input type="hidden" {...register('amount_php', { valueAsNumber: true })} />

            <div className="rounded-xl border border-teal-200 bg-primary-tint/50 p-3.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">Pay Remaining Balance in Full</span>
                <span className="font-heading text-base font-bold tabular-nums text-primary">
                  {formatPHP(selectedMaxPayable)}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Remaining balances are settled in full via PayMongo (GCash, Maya, QR Ph, or Card).
              </p>
              {errors.amount_php && (
                <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">
                  {errors.amount_php.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pay-remarks">Note (optional)</Label>
              <Input
                id="pay-remarks"
                placeholder="e.g. Final service balance"
                {...register('remarks')}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isPending || isRedirecting}
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isPending || isRedirecting || selectedMaxPayable <= 0}>
                {(isPending || isRedirecting) && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                <span>Pay with PayMongo</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {/* Request Refund Modal */}
      <Dialog
        open={Boolean(refundTarget)}
        onOpenChange={(open) => {
          if (!open) setRefundTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request Cancellation Refund</DialogTitle>
            <DialogDescription>
              {refundTarget
                ? `Refund eligible balance for ${getApplianceDisplayName(refundTarget)} (${refundTarget.ticket_id}).`
                : 'Request refund for your cancelled booking.'}
            </DialogDescription>
          </DialogHeader>

          {feedback && refundTarget && <FormBanner type={feedback.type} message={feedback.message} />}

          {refundTarget && (() => {
            const rs = getTicketPaymentSummary(refundTarget)
            return (
              <form onSubmit={handleRefundSubmit} className="space-y-4">
                <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Verified Paid</span>
                    <span className="font-semibold tabular-nums">{formatPHP(rs.verifiedPaid)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{SERVICE_FEE_LABEL}</span>
                    <span className="font-semibold tabular-nums text-rose-700">
                      - {formatPHP(rs.serviceFeePhp)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-dashed border-border pt-2 text-sm font-bold">
                    <span>Refundable Amount</span>
                    <span className="tabular-nums text-primary">
                      {formatPHP(rs.refundableRemainingPhp)}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="refund-reason">Reason (optional)</Label>
                  <Input
                    id="refund-reason"
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    placeholder="e.g. Booking cancelled prior to technician dispatch"
                  />
                </div>

                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isPending}
                    onClick={() => setRefundTarget(null)}
                  >
                    Close
                  </Button>
                  <Button type="submit" disabled={isPending}>
                    {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    <span>Submit Refund Request</span>
                  </Button>
                </DialogFooter>
              </form>
            )
          })()}
        </DialogContent>
      </Dialog>
    </div>
  )
}
