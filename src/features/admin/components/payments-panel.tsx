'use client'

import * as React from 'react'
import { useForm, Controller, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  CheckCircle2,
  CreditCard,
  Download,
  Filter,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  X,
  XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog'
import { EmptyState } from '@/components/shared/empty-state'
import { FormBanner } from '@/components/shared/form-banner'
import { ScrollableList } from '@/components/shared/scrollable-list'
import { StatusBadge } from '@/components/shared/status-badge'
import {
  PAYMENT_METHODS,
  SERVICE_FEE_LABEL,
  getApplianceDisplayName,
  getServiceBookingFeePhp,
} from '@/lib/constants'
import { formatManilaDate, formatPHP, humanizeLabel } from '@/lib/formatters'
import { getTicketPaymentSummary } from '@/lib/payments'
import type { PaymentDetailView, RepairDetailView } from '@/types/database'
import {
  adminCancelPaymentAction,
  adminProcessRefundAction,
  adminRecordPaymentAction,
  adminVerifyPaymentAction,
} from '../actions/admin-actions'
import {
  adminRecordPaymentSchema,
  type AdminRecordPaymentInput,
} from '../schemas/admin-schemas'

interface AdminPaymentsPanelProps {
  payments: PaymentDetailView[]
  repairs: RepairDetailView[]
}

type LedgerSort = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc'

const LEDGER_STATUS_OPTIONS = [
  'pending_verification',
  'verified',
  'refund_requested',
  'refunded',
  'cancelled',
] as const

export function AdminPaymentsPanel({ payments, repairs }: AdminPaymentsPanelProps) {
  const [search, setSearch] = React.useState('')
  const [filterOpen, setFilterOpen] = React.useState(false)
  const [statusFilter, setStatusFilter] = React.useState('all')
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [sortBy, setSortBy] = React.useState<LedgerSort>('date_desc')
  const [recordOpen, setRecordOpen] = React.useState(false)
  const [refundTarget, setRefundTarget] = React.useState<PaymentDetailView | null>(null)
  const [usePayMongoRefund, setUsePayMongoRefund] = React.useState(false)
  const [refundRefInput, setRefundRefInput] = React.useState('')
  const [refundRemarksInput, setRefundRemarksInput] = React.useState('')
  const [feedback, setFeedback] = React.useState<{ type: 'error' | 'success'; message: string } | null>(
    null
  )
  const [isPending, startTransition] = React.useTransition()

  const repairByTicketId = React.useMemo(
    () => new Map(repairs.map((r) => [r.ticket_id, r])),
    [repairs]
  )

  const activeTickets = repairs.filter((r) => {
    const summary = getTicketPaymentSummary(r)
    return summary.canRecordFieldPayment
  })

  const form = useForm<AdminRecordPaymentInput>({
    resolver: zodResolver(adminRecordPaymentSchema),
    mode: 'onBlur',
    defaultValues: {
      ticket_id: activeTickets[0]?.ticket_id ?? '',
      payment_method: 'GCash',
      amount_php: 0,
      installment_no: null,
      reference_no: '',
      remarks: '',
      verify_immediately: true,
    },
  })

  const selectedMethod = useWatch({ control: form.control, name: 'payment_method' })

  function openRecordModal() {
    const t = activeTickets[0]
    const balance = t ? getTicketPaymentSummary(t).payableRemaining : 0
    form.reset({
      ticket_id: t?.ticket_id ?? '',
      payment_method: 'GCash',
      amount_php: balance,
      installment_no: null,
      reference_no: '',
      remarks: '',
      verify_immediately: true,
    })
    setFeedback(null)
    setRecordOpen(true)
  }

  function openRefundModal(pay: PaymentDetailView) {
    setFeedback(null)
    setRefundTarget(pay)
    setUsePayMongoRefund(Boolean(pay.paymongo_payment_id))
    setRefundRefInput('')
    setRefundRemarksInput(pay.refund_reason ?? '')
  }

  function onRecordSubmit(values: AdminRecordPaymentInput) {
    setFeedback(null)
    startTransition(async () => {
      const result = await adminRecordPaymentAction(values)
      if (result.success) {
        setRecordOpen(false)
        setFeedback({ type: 'success', message: result.message })
      } else {
        setFeedback({ type: 'error', message: result.error })
      }
    })
  }

  function handleProcessRefund(e: React.FormEvent) {
    e.preventDefault()
    if (!refundTarget) return
    setFeedback(null)
    startTransition(async () => {
      const result = await adminProcessRefundAction({
        payment_id: refundTarget.payment_id,
        use_paymongo: usePayMongoRefund,
        refund_reference_no: refundRefInput,
        remarks: refundRemarksInput,
      })
      if (result.success) {
        setRefundTarget(null)
        setFeedback({ type: 'success', message: result.message })
      } else {
        setFeedback({ type: 'error', message: result.error })
      }
    })
  }

  function handleVerify(pay: PaymentDetailView) {
    setFeedback(null)
    startTransition(async () => {
      const result = await adminVerifyPaymentAction(pay.ticket_id, pay.payment_id)
      if (result.success) {
        setFeedback({ type: 'success', message: result.message })
      } else {
        setFeedback({ type: 'error', message: result.error })
      }
    })
  }

  function handleCancel(paymentId: string) {
    setFeedback(null)
    startTransition(async () => {
      const result = await adminCancelPaymentAction(paymentId)
      if (result.success) {
        setFeedback({ type: 'success', message: result.message })
      } else {
        setFeedback({ type: 'error', message: result.error })
      }
    })
  }

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = payments.filter((p) => {
      const pDate = p.payment_date.slice(0, 10)
      if (dateFrom && pDate < dateFrom) return false
      if (dateTo && pDate > dateTo) return false
      if (statusFilter !== 'all' && p.payment_status !== statusFilter) return false
      if (!q) return true
      return (
        p.payment_id.toLowerCase().includes(q) ||
        p.ticket_id.toLowerCase().includes(q) ||
        (p.reference_no ?? '').toLowerCase().includes(q) ||
        (p.refund_reference_no ?? '').toLowerCase().includes(q) ||
        getApplianceDisplayName(p).toLowerCase().includes(q) ||
        `${p.customer_first_name} ${p.customer_last_name}`.toLowerCase().includes(q)
      )
    })

    return [...list].sort((a, b) => {
      if (sortBy === 'date_desc') return b.payment_date.localeCompare(a.payment_date)
      if (sortBy === 'date_asc') return a.payment_date.localeCompare(b.payment_date)
      if (sortBy === 'amount_desc') return Number(b.amount_php) - Number(a.amount_php)
      return Number(a.amount_php) - Number(b.amount_php)
    })
  }, [payments, dateFrom, dateTo, statusFilter, search, sortBy])

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) + (dateFrom ? 1 : 0) + (dateTo ? 1 : 0) + (sortBy !== 'date_desc' ? 1 : 0)

  function getRefundBreakdown(pay: PaymentDetailView) {
    const linkedRepair = repairByTicketId.get(pay.ticket_id)
    const serviceFee = Number(
      pay.service_fee_php ||
        linkedRepair?.service_fee_php ||
        (pay.service_type ? getServiceBookingFeePhp(pay.service_type) : 0)
    )
    const verifiedTotal = Number(linkedRepair?.verified_paid_php ?? pay.amount_php)
    const refundable =
      Number(pay.refund_amount_php ?? 0) > 0
        ? Number(pay.refund_amount_php)
        : Math.max(0, Math.round((verifiedTotal - serviceFee) * 100) / 100)
    const canRefund =
      pay.payment_status === 'refund_requested' ||
      (pay.payment_status === 'verified' &&
        (linkedRepair?.status === 'cancelled' || pay.repair_status === 'cancelled') &&
        refundable > 0 &&
        (linkedRepair?.refunded_php ?? 0) === 0)
    return { serviceFee, verifiedTotal, refundable, canRefund }
  }

  function handleExportCsv() {
    const header = [
      'Payment ID',
      'Ticket ID',
      'Appliance',
      'Customer',
      'Method',
      'Amount PHP',
      'Service Fee (Non-Refundable)',
      'Refunded PHP',
      'Reference No',
      'Refund Ref No',
      'Payment Date',
      'Status',
    ]
    const rows = filtered.map((p) => [
      p.payment_id,
      p.ticket_id,
      getApplianceDisplayName(p),
      `${p.customer_first_name} ${p.customer_last_name}`,
      p.payment_method ?? 'Online',
      String(p.amount_php),
      String(p.service_fee_php ?? 0),
      String(p.refund_amount_php ?? 0),
      p.reference_no ?? '',
      p.refund_reference_no ?? '',
      p.payment_date,
      p.payment_status,
    ])
    const csv = [header, ...rows]
      .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `spindle-payments-ledger-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Payments &amp; Verification Ledger</CardTitle>
            <CardDescription>
              Verify customer payments, record walk-in collections, and process refunds minus the non-refundable service fee.
            </CardDescription>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={handleExportCsv} disabled={filtered.length === 0}>
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Export CSV</span>
            </Button>
            <Button onClick={openRecordModal} disabled={activeTickets.length === 0}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Record Payment</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {feedback && !recordOpen && !refundTarget && (
            <FormBanner type={feedback.type} message={feedback.message} />
          )}

          {/* Search + Filter Button Bar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search payment ID, ticket, appliance, ref..."
                  aria-label="Search payment ledger"
                  className="pl-9"
                />
              </div>

              <Button
                type="button"
                variant={filterOpen || activeFilterCount > 0 ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => setFilterOpen((prev) => !prev)}
                aria-expanded={filterOpen}
              >
                <Filter className="h-4 w-4" aria-hidden="true" />
                <span>Filter</span>
                {activeFilterCount > 0 && (
                  <span className="ml-1 inline-flex min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-white">
                    {activeFilterCount}
                  </span>
                )}
              </Button>

              {activeFilterCount > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setStatusFilter('all')
                    setDateFrom('')
                    setDateTo('')
                    setSortBy('date_desc')
                  }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset</span>
                </Button>
              )}
            </div>
          </div>

          {filterOpen && (
            <div className="grid gap-3 rounded-xl border border-border bg-muted/25 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor="ledger-date-from" className="text-xs">
                  Date From
                </Label>
                <Input
                  id="ledger-date-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="ledger-date-to" className="text-xs">
                  Date To
                </Label>
                <Input
                  id="ledger-date-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="ledger-status" className="text-xs">
                  Payment Status
                </Label>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger id="ledger-status">
                    <SelectValue placeholder="All Statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    {LEDGER_STATUS_OPTIONS.map((st) => (
                      <SelectItem key={st} value={st}>
                        {humanizeLabel(st)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="ledger-sort" className="text-xs">
                  Sort By
                </Label>
                <Select value={sortBy} onValueChange={(v) => setSortBy(v as LedgerSort)}>
                  <SelectTrigger id="ledger-sort">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="date_desc">Date: Newest First</SelectItem>
                    <SelectItem value="date_asc">Date: Oldest First</SelectItem>
                    <SelectItem value="amount_desc">Amount: Highest First</SelectItem>
                    <SelectItem value="amount_asc">Amount: Lowest First</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {payments.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="No payment transactions yet"
              description="Customer payments and field technician collections will populate this verification ledger."
            />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No matching payments"
              description="No entries match your selected date range, search, or status filter."
            />
          ) : (
            <>
              <ScrollableList regionLabel="Master PHP payment ledger list" className="md:hidden p-0.5 pr-1">
                <div className="space-y-3">
                  {filtered.map((pay) => {
                    const rb = getRefundBreakdown(pay)
                    return (
                      <div key={pay.payment_id} className="rounded-xl border border-border bg-card p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="font-mono text-xs font-semibold text-primary">
                              {pay.payment_id} &middot; {pay.ticket_id}
                            </span>
                            <p className="mt-0.5 font-heading text-base font-bold tabular-nums text-foreground">
                              {formatPHP(pay.amount_php)}
                            </p>
                          </div>
                          <StatusBadge status={pay.payment_status} />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {pay.customer_first_name} {pay.customer_last_name} &middot; {getApplianceDisplayName(pay)} &middot;{' '}
                          {pay.payment_method || 'Online'} ({pay.reference_no || 'Cash'})
                        </p>
                        {pay.payment_status === 'refunded' && (
                          <p className="text-xs font-medium text-sky-700">
                            Refunded {formatPHP(pay.refund_amount_php ?? 0)} (Ref: {pay.refund_reference_no})
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
                          <span>{formatManilaDate(pay.payment_date)}</span>
                          <div className="inline-flex items-center gap-1.5">
                            {pay.payment_status === 'pending_verification' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={isPending}
                                onClick={() => handleVerify(pay)}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Verify</span>
                              </Button>
                            )}
                            {rb.canRefund && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openRefundModal(pay)}
                              >
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Process Refund</span>
                              </Button>
                            )}
                            {!['cancelled', 'refunded'].includes(pay.payment_status) && (
                              <ConfirmationDialog
                                trigger={
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Cancel payment ${pay.payment_id}`}
                                  >
                                    <XCircle className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                                  </Button>
                                }
                                title={`Cancel payment entry ${pay.payment_id}?`}
                                description="Marks this payment entry as cancelled and excludes it from verified PHP totals."
                                confirmLabel="Cancel Payment"
                                isPending={isPending}
                                onConfirm={() => handleCancel(pay.payment_id)}
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </ScrollableList>

              <div className="hidden md:block">
                <Table regionLabel="Master PHP payment ledger">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-2.5">Payment ID</TableHead>
                      <TableHead className="px-2.5">Ticket &amp; Customer</TableHead>
                      <TableHead className="px-2.5">Method &amp; Ref No.</TableHead>
                      <TableHead className="px-2.5">Amount</TableHead>
                      <TableHead className="px-2.5">Collected / Date</TableHead>
                      <TableHead className="px-2.5">Status</TableHead>
                      <TableHead className="px-2.5 text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((pay) => {
                      const rb = getRefundBreakdown(pay)
                      return (
                        <TableRow key={pay.payment_id}>
                          <TableCell className="px-2.5 py-3 font-mono text-xs font-semibold text-primary whitespace-nowrap">
                            {pay.payment_id}
                          </TableCell>
                          <TableCell className="px-2.5 py-3 max-w-[185px]">
                            <p className="font-mono text-xs font-semibold truncate" title={`${pay.ticket_id} · ${getApplianceDisplayName(pay)}`}>
                              {pay.ticket_id} &middot; {getApplianceDisplayName(pay)}
                            </p>
                            <p className="text-xs text-muted-foreground truncate">
                              {pay.customer_first_name} {pay.customer_last_name}
                            </p>
                          </TableCell>
                          <TableCell className="px-2.5 py-3 max-w-[155px]">
                            <p className="text-xs font-medium truncate">{pay.payment_method || 'Online'}</p>
                            <p
                              className="font-mono text-[11px] text-muted-foreground truncate"
                              title={pay.reference_no ?? undefined}
                            >
                              {pay.reference_no || 'No ref'}
                              {pay.installment_no ? ` · Inst #${pay.installment_no}` : ''}
                            </p>
                            {pay.refund_reference_no && (
                              <p
                                className="font-mono text-[11px] text-sky-700 truncate"
                                title={pay.refund_reference_no}
                              >
                                Refund Ref: {pay.refund_reference_no}
                              </p>
                            )}
                          </TableCell>
                          <TableCell className="px-2.5 py-3 tabular-nums whitespace-nowrap">
                            <p className="text-xs font-semibold text-foreground">{formatPHP(pay.amount_php)}</p>
                            {rb.serviceFee > 0 && (
                              <p className="text-[11px] text-muted-foreground">
                                Fee: {formatPHP(rb.serviceFee)}
                              </p>
                            )}
                            {pay.payment_status === 'refunded' && (
                              <p className="text-[11px] font-medium text-sky-700">
                                Refunded: {formatPHP(pay.refund_amount_php ?? 0)}
                              </p>
                            )}
                          </TableCell>
                          <TableCell className="px-2.5 py-3 text-xs text-muted-foreground max-w-[140px]">
                            <p className="truncate">
                              {pay.received_by_first_name
                                ? `${pay.received_by_first_name} ${pay.received_by_last_name}`
                                : pay.paymongo_checkout_id || pay.paymongo_payment_id
                                  ? 'PayMongo Checkout'
                                  : 'Customer Portal'}
                            </p>
                            <p className="whitespace-nowrap">{formatManilaDate(pay.payment_date)}</p>
                          </TableCell>
                          <TableCell className="px-2.5 py-3">
                            <StatusBadge status={pay.payment_status} />
                          </TableCell>
                          <TableCell className="px-2.5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {pay.payment_status === 'pending_verification' && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  disabled={isPending}
                                  onClick={() => handleVerify(pay)}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Verify</span>
                                </Button>
                              )}
                              {rb.canRefund && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openRefundModal(pay)}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Refund</span>
                                </Button>
                              )}
                              {!['cancelled', 'refunded'].includes(pay.payment_status) && (
                                <ConfirmationDialog
                                  trigger={
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      aria-label={`Cancel payment ${pay.payment_id}`}
                                    >
                                      <XCircle className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                                    </Button>
                                  }
                                  title={`Cancel payment entry ${pay.payment_id}?`}
                                  description="Marks this payment entry as cancelled and excludes it from verified PHP totals."
                                  confirmLabel="Cancel Payment"
                                  isPending={isPending}
                                  onConfirm={() => handleCancel(pay.payment_id)}
                                />
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>

        {/* Record Payment Dialog */}
        <Dialog open={recordOpen} onOpenChange={setRecordOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Record Ticket Payment</DialogTitle>
              <DialogDescription>
                Log a customer payment in PHP and optionally verify it immediately.
              </DialogDescription>
            </DialogHeader>

            {feedback && recordOpen && <FormBanner type={feedback.type} message={feedback.message} />}

            <form onSubmit={form.handleSubmit(onRecordSubmit)} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="adm-pay-ticket">Repair Ticket</Label>
                <Controller
                  name="ticket_id"
                  control={form.control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="adm-pay-ticket">
                        <SelectValue placeholder="Select ticket" />
                      </SelectTrigger>
                      <SelectContent>
                        {activeTickets.map((t) => (
                          <SelectItem key={t.ticket_id} value={t.ticket_id}>
                            {t.ticket_id} — {t.customer_first_name} {t.customer_last_name} ({getApplianceDisplayName(t)})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                {form.formState.errors.ticket_id && (
                  <p role="alert" className="text-xs text-destructive">
                    {form.formState.errors.ticket_id.message}
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="adm-pay-method">Payment Method</Label>
                  <Controller
                    name="payment_method"
                    control={form.control}
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="adm-pay-method">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PAYMENT_METHODS.map((m) => (
                            <SelectItem key={m} value={m}>
                              {m}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="adm-pay-amount">Amount (PHP)</Label>
                  <Input
                    id="adm-pay-amount"
                    type="number"
                    step="0.01"
                    min="1"
                    {...form.register('amount_php', { valueAsNumber: true })}
                  />
                  {form.formState.errors.amount_php && (
                    <p role="alert" className="text-xs text-destructive">
                      {form.formState.errors.amount_php.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="adm-pay-ref">
                    Reference No. {selectedMethod !== 'Cash' && <span className="text-destructive">*</span>}
                  </Label>
                  <Input id="adm-pay-ref" {...form.register('reference_no')} />
                  {form.formState.errors.reference_no && (
                    <p role="alert" className="text-xs text-destructive">
                      {form.formState.errors.reference_no.message}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="adm-pay-inst">Installment No.</Label>
                  <Input
                    id="adm-pay-inst"
                    type="number"
                    min="1"
                    {...form.register('installment_no', {
                      setValueAs: (v) => (v === '' || v === null ? null : Number(v)),
                    })}
                  />
                  {form.formState.errors.installment_no && (
                    <p role="alert" className="text-xs text-destructive">
                      {form.formState.errors.installment_no.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="adm-pay-rem">Remarks</Label>
                <Input id="adm-pay-rem" {...form.register('remarks')} />
              </div>

              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <Controller
                  name="verify_immediately"
                  control={form.control}
                  render={({ field }) => (
                    <Checkbox
                      checked={field.value}
                      onCheckedChange={(v) => field.onChange(v === true)}
                    />
                  )}
                />
                <span>Verify immediately and settle ticket balance if paid in full</span>
              </label>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setRecordOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={isPending}>
                  {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>Save Payment</span>
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Process Refund Dialog */}
        <Dialog
          open={Boolean(refundTarget)}
          onOpenChange={(open) => {
            if (!open) setRefundTarget(null)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Process Ticket Refund</DialogTitle>
              <DialogDescription>
                {refundTarget
                  ? `${refundTarget.ticket_id} · ${refundTarget.customer_first_name} ${refundTarget.customer_last_name}`
                  : 'Process refund minus non-refundable service fee.'}
              </DialogDescription>
            </DialogHeader>

            {feedback && refundTarget && <FormBanner type={feedback.type} message={feedback.message} />}

            {refundTarget && (() => {
              const rb = getRefundBreakdown(refundTarget)
              return (
                <form onSubmit={handleProcessRefund} className="space-y-4">
                  <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Total Verified Paid</span>
                      <span className="font-semibold tabular-nums">
                        {formatPHP(rb.verifiedTotal)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{SERVICE_FEE_LABEL}</span>
                      <span className="font-semibold tabular-nums text-rose-700">
                        - {formatPHP(rb.serviceFee)}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-dashed border-border pt-2 text-sm font-bold">
                      <span>Refund Amount</span>
                      <span className="tabular-nums text-primary">{formatPHP(rb.refundable)}</span>
                    </div>
                  </div>

                  {refundTarget.paymongo_payment_id && (
                    <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                      <Checkbox
                        checked={usePayMongoRefund}
                        onCheckedChange={(v) => setUsePayMongoRefund(v === true)}
                      />
                      <span>Issue automated refund via PayMongo API ({refundTarget.paymongo_payment_id})</span>
                    </label>
                  )}

                  {!usePayMongoRefund && (
                    <div className="space-y-1.5">
                      <Label htmlFor="adm-refund-ref">
                        Refund Reference No. <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="adm-refund-ref"
                        required
                        value={refundRefInput}
                        onChange={(e) => setRefundRefInput(e.target.value)}
                        placeholder="e.g. GCASH-REF-2026-001 or CASH-VOUCHER"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="adm-refund-rem">Refund Notes / Remarks</Label>
                    <Input
                      id="adm-refund-rem"
                      value={refundRemarksInput}
                      onChange={(e) => setRefundRemarksInput(e.target.value)}
                      placeholder="Optional notes visible to customer & team"
                    />
                  </div>

                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isPending}
                      onClick={() => setRefundTarget(null)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={isPending || rb.refundable <= 0}>
                      {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                      <span>Confirm Refund ({formatPHP(rb.refundable)})</span>
                    </Button>
                  </DialogFooter>
                </form>
              )
            })()}
          </DialogContent>
        </Dialog>
      </Card>
    </div>
  )
}
