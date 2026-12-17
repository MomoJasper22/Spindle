'use client'

import * as React from 'react'
import { useForm, Controller, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  Pencil,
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
import { toast } from '@/lib/toast'
import { EmptyState } from '@/components/shared/empty-state'
import { PaginationControls } from '@/components/shared/pagination-controls'
import { SearchableCombobox, type ComboboxOption } from '@/components/shared/searchable-combobox'
import { StatusBadge } from '@/components/shared/status-badge'
import {
  PAYMENT_METHODS,
  SERVICE_FEE_LABEL,
  getApplianceDisplayName,
  getServiceBookingFeePhp,
  type PaymentMethod,
  type ServiceType,
} from '@/lib/constants'
import { formatManilaDate, formatPHP, humanizeLabel } from '@/lib/formatters'
import { getTicketPaymentSummary } from '@/lib/payments'
import type { PaymentDetailView, RepairDetailView } from '@/types/database'
import {
  adminCancelPaymentAction,
  adminProcessRefundAction,
  adminRecordPaymentAction,
  adminUpdatePaymentDetailsAction,
  adminVerifyPaymentAction,
} from '../actions/admin-actions'
import {
  lookupRepairsForPaymentAction,
  searchAdminPaymentsAction,
  type LedgerSort,
} from '../actions/admin-query-actions'
import {
  adminRecordPaymentSchema,
  adminUpdatePaymentDetailsSchema,
  type AdminRecordPaymentInput,
  type AdminUpdatePaymentDetailsInput,
} from '../schemas/admin-schemas'

interface AdminPaymentsPanelProps {
  initialStatus?: string
}

const PAGE_SIZE = 10

const LEDGER_STATUS_OPTIONS = [
  'pending_verification',
  'verified',
  'refund_requested',
  'refunded',
  'cancelled',
] as const

function canEditPaymentDetails(pay: PaymentDetailView): boolean {
  return (
    !['cancelled', 'refunded'].includes(pay.payment_status) &&
    !pay.paymongo_checkout_id &&
    !pay.paymongo_payment_id
  )
}

export function AdminPaymentsPanel({ initialStatus }: AdminPaymentsPanelProps) {
  const [search, setSearch] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState(initialStatus ?? 'all')
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [sortBy, setSortBy] = React.useState<LedgerSort>('date_desc')

  const [rows, setRows] = React.useState<PaymentDetailView[]>([])
  const [repairsByTicketId, setRepairsByTicketId] = React.useState<Record<string, RepairDetailView>>({})
  const [totalCount, setTotalCount] = React.useState(0)
  const [page, setPage] = React.useState(1)
  const [hasSearched, setHasSearched] = React.useState(false)
  const [isFetching, setIsFetching] = React.useState(false)

  const [ticketOptions, setTicketOptions] = React.useState<ComboboxOption[]>([])
  const [lookupRepairsMap, setLookupRepairsMap] = React.useState<Record<string, RepairDetailView>>({})
  const [isSearchingTickets, setIsSearchingTickets] = React.useState(false)

  const [recordOpen, setRecordOpen] = React.useState(false)
  const [editTarget, setEditTarget] = React.useState<PaymentDetailView | null>(null)
  const [refundTarget, setRefundTarget] = React.useState<PaymentDetailView | null>(null)
  const [usePayMongoRefund, setUsePayMongoRefund] = React.useState(false)
  const [refundRefInput, setRefundRefInput] = React.useState('')
  const [refundRemarksInput, setRefundRemarksInput] = React.useState('')
  const [isPending, startTransition] = React.useTransition()

  async function runSearch(
    nextPage = 1,
    overrides?: { status?: string; sortBy?: LedgerSort; dateFrom?: string; dateTo?: string; query?: string }
  ) {
    const activeFrom = overrides?.dateFrom ?? dateFrom
    const activeTo = overrides?.dateTo ?? dateTo
    if (activeFrom && activeTo && activeFrom > activeTo) {
      toast.error('Start date cannot be after end date.')
      return
    }
    setIsFetching(true)
    try {
      const res = await searchAdminPaymentsAction({
        query: overrides?.query ?? search,
        status: overrides?.status ?? statusFilter,
        sortBy: overrides?.sortBy ?? sortBy,
        dateFrom: activeFrom,
        dateTo: activeTo,
        page: nextPage,
        pageSize: PAGE_SIZE,
      })
      setRows(res.rows)
      setRepairsByTicketId(res.repairsByTicketId)
      setTotalCount(res.totalCount)
      setPage(res.page)
      setHasSearched(true)
    } catch {
      toast.error('Failed to search payment ledger.')
    } finally {
      setIsFetching(false)
    }
  }

  React.useEffect(() => {
    if (!initialStatus) return
    let cancelled = false
    async function loadInitial() {
      setIsFetching(true)
      try {
        const res = await searchAdminPaymentsAction({
          status: initialStatus,
          sortBy: 'date_desc',
          page: 1,
          pageSize: PAGE_SIZE,
        })
        if (!cancelled) {
          setRows(res.rows)
          setRepairsByTicketId(res.repairsByTicketId)
          setTotalCount(res.totalCount)
          setPage(res.page)
          setHasSearched(true)
        }
      } catch {
        if (!cancelled) toast.error('Failed to load payment ledger.')
      } finally {
        if (!cancelled) setIsFetching(false)
      }
    }
    void loadInitial()
    return () => {
      cancelled = true
    }
  }, [initialStatus])

  const handleTicketSearch = React.useCallback(async (query: string) => {
    setIsSearchingTickets(true)
    try {
      const repairs = await lookupRepairsForPaymentAction(query)
      const map: Record<string, RepairDetailView> = {}
      const opts: ComboboxOption[] = []
      for (const r of repairs) {
        map[r.ticket_id] = r
        const summary = getTicketPaymentSummary(r)
        if (!summary.canRecordFieldPayment) continue
        opts.push({
          value: r.ticket_id,
          label: `${r.ticket_id} — ${r.customer_first_name} ${r.customer_last_name}`,
          sublabel: `${getApplianceDisplayName(r)} · Balance: ${formatPHP(summary.payableRemaining)}`,
        })
      }
      setLookupRepairsMap(map)
      setTicketOptions(opts)
    } catch {
      setTicketOptions([])
    } finally {
      setIsSearchingTickets(false)
    }
  }, [])

  const form = useForm<AdminRecordPaymentInput>({
    resolver: zodResolver(adminRecordPaymentSchema),
    mode: 'onBlur',
    defaultValues: {
      ticket_id: '',
      payment_method: 'GCash',
      amount_php: 0,
      reference_no: '',
      remarks: '',
      verify_immediately: true,
    },
  })

  const selectedMethod = useWatch({ control: form.control, name: 'payment_method' })

  const editForm = useForm<AdminUpdatePaymentDetailsInput>({
    resolver: zodResolver(adminUpdatePaymentDetailsSchema),
    mode: 'onBlur',
    defaultValues: {
      payment_id: '',
      payment_method: 'Cash',
      reference_no: '',
    },
  })

  const selectedEditMethod = useWatch({ control: editForm.control, name: 'payment_method' })

  function openEditModal(pay: PaymentDetailView) {
    const defaultMethod = (PAYMENT_METHODS as readonly string[]).includes(pay.payment_method ?? '')
      ? (pay.payment_method as PaymentMethod)
      : 'Cash'
    editForm.reset({
      payment_id: pay.payment_id,
      payment_method: defaultMethod,
      reference_no: pay.reference_no ?? '',
    })
    setEditTarget(pay)
  }

  function onEditSubmit(values: AdminUpdatePaymentDetailsInput) {
    startTransition(async () => {
      const result = await adminUpdatePaymentDetailsAction(values)
      if (result.success) {
        setEditTarget(null)
        toast.success(result.message)
        if (hasSearched) await runSearch(page)
      } else {
        toast.error(result.error)
      }
    })
  }

  function openRecordModal() {
    form.reset({
      ticket_id: '',
      payment_method: 'GCash',
      amount_php: 0,
      reference_no: '',
      remarks: '',
      verify_immediately: true,
    })
    setRecordOpen(true)
  }

  function openRefundModal(pay: PaymentDetailView) {
    setRefundTarget(pay)
    setUsePayMongoRefund(Boolean(pay.paymongo_payment_id))
    setRefundRefInput('')
    setRefundRemarksInput(pay.refund_reason ?? '')
  }

  function onRecordSubmit(values: AdminRecordPaymentInput) {
    startTransition(async () => {
      const result = await adminRecordPaymentAction(values)
      if (result.success) {
        setRecordOpen(false)
        toast.success(result.message)
        await runSearch(1)
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleProcessRefund(e: React.FormEvent) {
    e.preventDefault()
    if (!refundTarget) return
    startTransition(async () => {
      const result = await adminProcessRefundAction({
        payment_id: refundTarget.payment_id,
        use_paymongo: usePayMongoRefund,
        refund_reference_no: refundRefInput,
        remarks: refundRemarksInput,
      })
      if (result.success) {
        setRefundTarget(null)
        toast.success(result.message)
        if (hasSearched) await runSearch(page)
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleVerify(pay: PaymentDetailView) {
    startTransition(async () => {
      const result = await adminVerifyPaymentAction(pay.ticket_id, pay.payment_id)
      if (result.success) {
        toast.success(result.message)
        if (hasSearched) await runSearch(page)
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleCancel(paymentId: string) {
    startTransition(async () => {
      const result = await adminCancelPaymentAction(paymentId)
      if (result.success) {
        toast.success(result.message)
        if (hasSearched) await runSearch(page)
      } else {
        toast.error(result.error)
      }
    })
  }

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) + (dateFrom ? 1 : 0) + (dateTo ? 1 : 0) + (sortBy !== 'date_desc' ? 1 : 0)

  function getRefundBreakdown(pay: PaymentDetailView) {
    const linkedRepair = repairsByTicketId[pay.ticket_id]
    const serviceFee = getServiceBookingFeePhp(
      ((linkedRepair?.service_type ?? pay.service_type ?? 'repair') as ServiceType)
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

          <Button onClick={openRecordModal}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Record Payment</span>
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void runSearch(1)
            }}
            className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center"
          >
            <div className="relative flex-1 min-w-[200px] max-w-xs">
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

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter by payment status">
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

            <Select value={sortBy} onValueChange={(v) => setSortBy(v as LedgerSort)}>
              <SelectTrigger className="w-full sm:w-44" aria-label="Sort payments">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="date_desc">Date: Newest First</SelectItem>
                <SelectItem value="date_asc">Date: Oldest First</SelectItem>
                <SelectItem value="amount_desc">Amount: Highest First</SelectItem>
                <SelectItem value="amount_asc">Amount: Lowest First</SelectItem>
              </SelectContent>
            </Select>

            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              <Input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Date from"
                title="Date from"
                className="w-full sm:w-36 text-xs"
              />
              <Input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="Date to"
                title="Date to"
                className="w-full sm:w-36 text-xs"
              />
            </div>

            <Button type="submit" disabled={isFetching} className="w-full sm:w-auto shrink-0">
              {isFetching ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Search</span>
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
          </form>

          {!hasSearched ? (
            <EmptyState
              icon={CreditCard}
              title="Search the payment ledger"
              description="Filter by payment status or date range, or enter a payment/ticket ID, then click Search to load transactions."
            />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No matching payments"
              description="No entries match your selected date range, search, or status filter."
            />
          ) : (
            <>
              <div className="space-y-3 md:hidden">
                {rows.map((pay) => {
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
                          {canEditPaymentDetails(pay) && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isPending}
                              onClick={() => openEditModal(pay)}
                              aria-label={`Edit payment method and reference number for ${pay.payment_id}`}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Edit</span>
                            </Button>
                          )}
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

              <div className="hidden md:block">
                <Table regionLabel="Master PHP payment ledger" className="table-fixed w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[11%] px-2.5">Payment ID</TableHead>
                      <TableHead className="w-[20%] px-2.5">Ticket &amp; Customer</TableHead>
                      <TableHead className="w-[16%] px-2.5">Method &amp; Ref No.</TableHead>
                      <TableHead className="w-[11%] px-2.5">Amount</TableHead>
                      <TableHead className="w-[12%] px-2.5">Collected / Date</TableHead>
                      <TableHead className="w-[14%] px-2.5">Status</TableHead>
                      <TableHead className="w-[16%] px-2.5 text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((pay) => {
                      const rb = getRefundBreakdown(pay)
                      return (
                        <TableRow key={pay.payment_id}>
                          <TableCell className="px-2.5 py-3 font-mono text-xs font-semibold text-primary truncate">
                            {pay.payment_id}
                          </TableCell>
                          <TableCell className="px-2.5 py-3 min-w-0">
                            <p className="font-mono text-xs font-semibold truncate" title={`${pay.ticket_id} · ${getApplianceDisplayName(pay)}`}>
                              {pay.ticket_id} &middot; {getApplianceDisplayName(pay)}
                            </p>
                            <p className="text-xs text-muted-foreground truncate">
                              {pay.customer_first_name} {pay.customer_last_name}
                            </p>
                          </TableCell>
                          <TableCell className="px-2.5 py-3 min-w-0">
                            <p className="text-xs font-medium truncate">{pay.payment_method || 'Online'}</p>
                            <p
                              className="font-mono text-[11px] text-muted-foreground truncate"
                              title={pay.reference_no ?? undefined}
                            >
                              {pay.reference_no || 'No ref'}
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
                          <TableCell className="px-2.5 py-3 tabular-nums">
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
                          <TableCell className="px-2.5 py-3 text-xs text-muted-foreground min-w-0">
                            <p className="truncate">
                              {pay.received_by_first_name
                                ? `${pay.received_by_first_name} ${pay.received_by_last_name}`
                                : pay.paymongo_checkout_id || pay.paymongo_payment_id
                                  ? 'PayMongo Checkout'
                                  : 'Customer Portal'}
                            </p>
                            <p className="truncate">{formatManilaDate(pay.payment_date)}</p>
                          </TableCell>
                          <TableCell className="px-2.5 py-3 min-w-0">
                            <StatusBadge
                              status={pay.payment_status}
                              className="max-w-full whitespace-normal text-left leading-tight"
                            />
                          </TableCell>
                          <TableCell className="px-2.5 py-3 text-right">
                            <div className="flex flex-wrap items-center justify-end gap-1">
                              {canEditPaymentDetails(pay) && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 w-8 p-0"
                                  disabled={isPending}
                                  onClick={() => openEditModal(pay)}
                                  aria-label={`Edit payment method and reference number for ${pay.payment_id}`}
                                >
                                  <Pencil className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                                </Button>
                              )}
                              {pay.payment_status === 'pending_verification' && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  className="h-8 px-2 text-xs"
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
                                  className="h-8 px-2 text-xs"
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
                                      className="h-8 w-8 p-0"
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

              <PaginationControls
                page={page}
                pageSize={PAGE_SIZE}
                totalCount={totalCount}
                onPageChange={(next) => void runSearch(next)}
                isLoading={isFetching}
                itemLabel="payments"
              />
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

            <form onSubmit={form.handleSubmit(onRecordSubmit)} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="adm-pay-ticket">Repair Ticket</Label>
                <Controller
                  name="ticket_id"
                  control={form.control}
                  render={({ field }) => (
                    <SearchableCombobox
                      id="adm-pay-ticket"
                      options={ticketOptions}
                      value={field.value}
                      onValueChange={(val) => {
                        field.onChange(val)
                        const selected = lookupRepairsMap[val]
                        if (selected) {
                          form.setValue('amount_php', getTicketPaymentSummary(selected).payableRemaining)
                        }
                      }}
                      onSearchChange={handleTicketSearch}
                      isLoading={isSearchingTickets}
                      placeholder="Search repair ticket..."
                      searchPlaceholder="Type ticket ID, customer, or appliance..."
                      emptyMessage="No tickets with balance due found."
                      ariaLabel="Repair Ticket"
                    />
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

        {/* Edit Payment Method & Reference Dialog */}
        <Dialog
          open={Boolean(editTarget)}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit Payment Method &amp; Ref No.</DialogTitle>
              <DialogDescription>
                {editTarget
                  ? `${editTarget.payment_id} · ${editTarget.ticket_id} · ${formatPHP(editTarget.amount_php)}`
                  : 'Update payment method and reference number for this manual entry.'}
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={editForm.handleSubmit(onEditSubmit)} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="adm-edit-pay-method">Payment Method</Label>
                <Controller
                  name="payment_method"
                  control={editForm.control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="adm-edit-pay-method">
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
                {editForm.formState.errors.payment_method && (
                  <p role="alert" className="text-xs text-destructive">
                    {editForm.formState.errors.payment_method.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="adm-edit-pay-ref">
                  Reference No.{' '}
                  {selectedEditMethod !== 'Cash' && <span className="text-destructive">*</span>}
                </Label>
                <Input
                  id="adm-edit-pay-ref"
                  placeholder={selectedEditMethod === 'Cash' ? 'Optional for Cash' : 'Enter transaction reference'}
                  {...editForm.register('reference_no')}
                />
                {editForm.formState.errors.reference_no && (
                  <p role="alert" className="text-xs text-destructive">
                    {editForm.formState.errors.reference_no.message}
                  </p>
                )}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isPending}
                  onClick={() => setEditTarget(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isPending}>
                  {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>Save Changes</span>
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
