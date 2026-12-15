'use client'

import * as React from 'react'
import { useForm, Controller, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  ArrowDownUp,
  CalendarRange,
  CheckCircle2,
  CreditCard,
  Download,
  Loader2,
  Plus,
  Search,
  TrendingUp,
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
  PAYMENT_STATUSES,
  REVENUE_GRANULARITIES,
  type RevenueGranularity,
} from '@/lib/constants'
import { formatManilaDate, formatPHP, humanizeLabel } from '@/lib/formatters'
import { getTicketPaymentSummary } from '@/lib/payments'
import { cn } from '@/lib/utils'
import type { PaymentDetailView, RepairDetailView } from '@/types/database'
import {
  adminCancelPaymentAction,
  adminRecordPaymentAction,
  adminVerifyPaymentAction,
} from '../actions/admin-actions'
import { adminRecordPaymentSchema, type AdminRecordPaymentInput } from '../schemas/admin-schemas'

interface AdminPaymentsPanelProps {
  payments: PaymentDetailView[]
  repairs: RepairDetailView[]
}

type RevenueSortKey = 'period_desc' | 'period_asc' | 'revenue_desc' | 'revenue_asc'

interface RevenueBucket {
  key: string
  label: string
  verifiedTotal: number
  pendingTotal: number
  verifiedCount: number
  totalCount: number
}

const MONTH_FORMATTER = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'UTC',
  year: 'numeric',
  month: 'long',
})

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
})

function parseISODateUTC(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1))
}

function getPeriodBucket(
  paymentDate: string,
  granularity: RevenueGranularity
): { key: string; label: string } {
  const iso = paymentDate.slice(0, 10)
  const dt = parseISODateUTC(iso)

  if (granularity === 'days') {
    return {
      key: iso,
      label: formatManilaDate(iso),
    }
  }

  if (granularity === 'weeks') {
    // Monday-based week bucket
    const dayOfWeek = dt.getUTCDay() // 0 = Sun, 1 = Mon...
    const diffToMonday = (dayOfWeek + 6) % 7
    const monday = new Date(dt)
    monday.setUTCDate(dt.getUTCDate() - diffToMonday)
    const sunday = new Date(monday)
    sunday.setUTCDate(monday.getUTCDate() + 6)

    const monISO = monday.toISOString().slice(0, 10)
    return {
      key: monISO,
      label: `${SHORT_DATE_FORMATTER.format(monday)} – ${SHORT_DATE_FORMATTER.format(sunday)}, ${sunday.getUTCFullYear()}`,
    }
  }

  if (granularity === 'months') {
    const key = iso.slice(0, 7)
    return {
      key,
      label: MONTH_FORMATTER.format(dt),
    }
  }

  const yearKey = iso.slice(0, 4)
  return {
    key: yearKey,
    label: yearKey,
  }
}

export function AdminPaymentsPanel({ payments, repairs }: AdminPaymentsPanelProps) {
  const [search, setSearch] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState('all')
  const [granularity, setGranularity] = React.useState<RevenueGranularity>('days')
  const [revenueSort, setRevenueSort] = React.useState<RevenueSortKey>('period_desc')
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [selectedPeriodKey, setSelectedPeriodKey] = React.useState<string | null>(null)
  const [recordOpen, setRecordOpen] = React.useState(false)
  const [feedback, setFeedback] = React.useState<{ type: 'error' | 'success'; message: string } | null>(
    null
  )
  const [isPending, startTransition] = React.useTransition()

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

  // Step 1: Date range & search filter for Revenue Breakdown
  const dateAndSearchFiltered = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    return payments.filter((p) => {
      const pDate = p.payment_date.slice(0, 10)
      if (dateFrom && pDate < dateFrom) return false
      if (dateTo && pDate > dateTo) return false
      if (!q) return true
      return (
        p.payment_id.toLowerCase().includes(q) ||
        p.ticket_id.toLowerCase().includes(q) ||
        (p.reference_no ?? '').toLowerCase().includes(q) ||
        `${p.customer_first_name} ${p.customer_last_name}`.toLowerCase().includes(q)
      )
    })
  }, [payments, dateFrom, dateTo, search])

  // Step 2: Period Revenue Breakdown grouped by Days / Weeks / Months / Years
  const revenueBuckets = React.useMemo(() => {
    const map = new Map<string, RevenueBucket>()
    for (const p of dateAndSearchFiltered) {
      if (p.payment_status === 'cancelled') continue
      const bucketInfo = getPeriodBucket(p.payment_date, granularity)
      const existing = map.get(bucketInfo.key) ?? {
        key: bucketInfo.key,
        label: bucketInfo.label,
        verifiedTotal: 0,
        pendingTotal: 0,
        verifiedCount: 0,
        totalCount: 0,
      }
      const amt = Number(p.amount_php)
      if (p.payment_status === 'verified') {
        existing.verifiedTotal += amt
        existing.verifiedCount += 1
      } else if (p.payment_status === 'pending_verification') {
        existing.pendingTotal += amt
      }
      existing.totalCount += 1
      map.set(bucketInfo.key, existing)
    }

    const list = Array.from(map.values())
    list.sort((a, b) => {
      if (revenueSort === 'period_desc') return b.key.localeCompare(a.key)
      if (revenueSort === 'period_asc') return a.key.localeCompare(b.key)
      if (revenueSort === 'revenue_desc') return b.verifiedTotal - a.verifiedTotal
      return a.verifiedTotal - b.verifiedTotal
    })
    return list
  }, [dateAndSearchFiltered, granularity, revenueSort])

  // Step 3: Ledger rows (apply statusFilter + optional selectedPeriodKey)
  const filtered = React.useMemo(() => {
    return dateAndSearchFiltered.filter((p) => {
      if (statusFilter !== 'all' && p.payment_status !== statusFilter) return false
      if (selectedPeriodKey) {
        const bucket = getPeriodBucket(p.payment_date, granularity)
        if (bucket.key !== selectedPeriodKey) return false
      }
      return true
    })
  }, [dateAndSearchFiltered, statusFilter, selectedPeriodKey, granularity])

  // Revenue KPIs for the current view (either selected period or full date/search filter)
  const kpiScope = React.useMemo(() => {
    if (!selectedPeriodKey) return dateAndSearchFiltered
    return dateAndSearchFiltered.filter(
      (p) => getPeriodBucket(p.payment_date, granularity).key === selectedPeriodKey
    )
  }, [dateAndSearchFiltered, selectedPeriodKey, granularity])

  const verifiedList = kpiScope.filter((p) => p.payment_status === 'verified')
  const pendingList = kpiScope.filter((p) => p.payment_status === 'pending_verification')
  const verifiedRevenue = verifiedList.reduce((sum, p) => sum + Number(p.amount_php), 0)
  const pendingRevenue = pendingList.reduce((sum, p) => sum + Number(p.amount_php), 0)
  const avgVerifiedPayment = verifiedList.length > 0 ? verifiedRevenue / verifiedList.length : 0

  const selectedPeriodLabel =
    revenueBuckets.find((b) => b.key === selectedPeriodKey)?.label ?? selectedPeriodKey

  function handleExportCsv() {
    const header = [
      'Payment ID',
      'Ticket ID',
      'Customer',
      'Method',
      'Amount PHP',
      'Reference No',
      'Payment Date',
      'Status',
    ]
    const rows = filtered.map((p) => [
      p.payment_id,
      p.ticket_id,
      `${p.customer_first_name} ${p.customer_last_name}`,
      p.payment_method,
      String(p.amount_php),
      p.reference_no ?? '',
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
    link.download = `spindle-payments-${granularity}${selectedPeriodKey ? `-${selectedPeriodKey}` : ''}-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      {/* Revenue Filter & Period Breakdown */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-primary" aria-hidden="true" />
              <span>Revenue Analytics &amp; Period Breakdown</span>
            </CardTitle>
            <CardDescription>
              Group and sort verified PHP revenue by days, weeks, months, or years. Click any period row to filter the ledger below.
            </CardDescription>
          </div>

          <div
            role="tablist"
            aria-label="Revenue period granularity"
            className="inline-flex rounded-xl border border-border bg-muted/50 p-1"
          >
            {REVENUE_GRANULARITIES.map((g) => (
              <button
                key={g}
                type="button"
                role="tab"
                aria-selected={granularity === g}
                onClick={() => {
                  setGranularity(g)
                  setSelectedPeriodKey(null)
                }}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors',
                  granularity === g
                    ? 'bg-card text-primary shadow-xs border border-border'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {g}
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {/* Date Range + Sort Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-muted-foreground">
                <CalendarRange className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Date Range:</span>
              </span>
              <Input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Revenue start date"
                className="h-8 w-36 bg-card text-xs"
              />
              <span className="text-muted-foreground">to</span>
              <Input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="Revenue end date"
                className="h-8 w-36 bg-card text-xs"
              />
              {(dateFrom || dateTo) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-muted-foreground"
                  onClick={() => {
                    setDateFrom('')
                    setDateTo('')
                  }}
                >
                  Clear Dates
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 font-semibold text-muted-foreground">
                <ArrowDownUp className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Sort:</span>
              </span>
              <Select value={revenueSort} onValueChange={(v) => setRevenueSort(v as RevenueSortKey)}>
                <SelectTrigger className="h-8 w-44 bg-card text-xs" aria-label="Sort revenue periods">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="period_desc">Period (Newest First)</SelectItem>
                  <SelectItem value="period_asc">Period (Oldest First)</SelectItem>
                  <SelectItem value="revenue_desc">Revenue (Highest First)</SelectItem>
                  <SelectItem value="revenue_asc">Revenue (Lowest First)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* 4 Revenue KPI Cards */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
              <p className="text-xs font-medium text-muted-foreground">Verified Revenue</p>
              <p className="mt-1 font-heading text-xl font-bold tabular-nums text-emerald-800">
                {formatPHP(verifiedRevenue)}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {selectedPeriodKey ? selectedPeriodLabel : 'All matching periods'}
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5">
              <p className="text-xs font-medium text-muted-foreground">Pending Verification</p>
              <p className="mt-1 font-heading text-xl font-bold tabular-nums text-amber-800">
                {formatPHP(pendingRevenue)}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {pendingList.length} pending {pendingList.length === 1 ? 'entry' : 'entries'}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-card p-3.5">
              <p className="text-xs font-medium text-muted-foreground">Verified Transactions</p>
              <p className="mt-1 font-heading text-xl font-bold tabular-nums text-foreground">
                {verifiedList.length}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">Confirmed collections</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-3.5">
              <p className="text-xs font-medium text-muted-foreground">Avg. Verified Payment</p>
              <p className="mt-1 font-heading text-xl font-bold tabular-nums text-foreground">
                {formatPHP(avgVerifiedPayment)}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">Per settled transaction</p>
            </div>
          </div>

          {/* Period Breakdown Table */}
          {revenueBuckets.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
              No non-cancelled payments in this date range yet.
            </p>
          ) : (
            <ScrollableList regionLabel="Revenue breakdown by period" maxHeightClassName="max-h-64" className="pr-1">
              <Table regionLabel="Revenue period summary">
                <TableHeader>
                  <TableRow>
                    <TableHead className="capitalize">{granularity.slice(0, -1)} Period</TableHead>
                    <TableHead>Transactions</TableHead>
                    <TableHead>Pending (PHP)</TableHead>
                    <TableHead className="text-right">Verified Revenue (PHP)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {revenueBuckets.map((bucket) => {
                    const isSelected = selectedPeriodKey === bucket.key
                    return (
                      <TableRow
                        key={bucket.key}
                        onClick={() =>
                          setSelectedPeriodKey((prev) => (prev === bucket.key ? null : bucket.key))
                        }
                        className={cn(
                          'cursor-pointer transition-colors',
                          isSelected ? 'bg-primary-tint/60 hover:bg-primary-tint/80' : 'hover:bg-muted/50'
                        )}
                      >
                        <TableCell className="font-medium text-foreground">
                          <span>{bucket.label}</span>
                          {isSelected && (
                            <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold uppercase text-primary-foreground">
                              Filtered
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">
                          {bucket.verifiedCount} verified / {bucket.totalCount} total
                        </TableCell>
                        <TableCell className="text-xs tabular-nums text-amber-800">
                          {formatPHP(bucket.pendingTotal)}
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums text-emerald-700">
                          {formatPHP(bucket.verifiedTotal)}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </ScrollableList>
          )}
        </CardContent>
      </Card>

      {/* Master Payment Ledger Table */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Payments &amp; Verification Ledger</CardTitle>
            <CardDescription>
              Verify GCash, Maya, QR Ph, bank transfer, and cash collections. Full settlement automatically completes repair tickets.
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
          {feedback && !recordOpen && <FormBanner type={feedback.type} message={feedback.message} />}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center flex-1">
              <div className="relative flex-1 max-w-sm">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search payment ID, ticket, ref #, customer..."
                  aria-label="Search payment ledger"
                  className="pl-9"
                />
              </div>

              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-full sm:w-52" aria-label="Filter by payment status">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {PAYMENT_STATUSES.map((st) => (
                    <SelectItem key={st} value={st}>
                      {humanizeLabel(st)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {selectedPeriodKey && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setSelectedPeriodKey(null)}
                className="self-start sm:self-auto"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Period: {selectedPeriodLabel}</span>
              </Button>
            )}
          </div>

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
              description="No entries match your selected period, search, or status filter."
            />
          ) : (
            <>
              <ScrollableList regionLabel="Master PHP payment ledger list" className="md:hidden p-0.5 pr-1">
                <div className="space-y-3">
                  {filtered.map((pay) => (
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
                        {pay.customer_first_name} {pay.customer_last_name} &middot; {pay.payment_method} (
                        {pay.reference_no || 'Cash'})
                      </p>
                      <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs text-muted-foreground">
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
                          {pay.payment_status !== 'cancelled' && (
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
                  ))}
                </div>
              </ScrollableList>

              <div className="hidden md:block">
                <Table regionLabel="Master PHP payment ledger">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Payment ID</TableHead>
                      <TableHead>Ticket &amp; Customer</TableHead>
                      <TableHead>Method &amp; Ref No.</TableHead>
                      <TableHead>Amount (PHP)</TableHead>
                      <TableHead>Collected By / Date</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((pay) => (
                      <TableRow key={pay.payment_id}>
                        <TableCell className="font-mono text-xs font-semibold text-primary">
                          {pay.payment_id}
                        </TableCell>
                        <TableCell>
                          <p className="font-mono text-xs font-semibold">{pay.ticket_id}</p>
                          <p className="text-xs text-muted-foreground">
                            {pay.customer_first_name} {pay.customer_last_name}
                          </p>
                        </TableCell>
                        <TableCell>
                          <p className="font-medium">{pay.payment_method}</p>
                          <p className="font-mono text-xs text-muted-foreground">
                            {pay.reference_no || 'No ref'}
                            {pay.installment_no ? ` · Inst #${pay.installment_no}` : ''}
                          </p>
                        </TableCell>
                        <TableCell className="font-semibold tabular-nums">
                          {formatPHP(pay.amount_php)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          <p>
                            {pay.received_by_first_name
                              ? `${pay.received_by_first_name} ${pay.received_by_last_name}`
                              : pay.paymongo_checkout_id || pay.paymongo_payment_id
                                ? 'PayMongo Checkout'
                                : 'Customer Portal'}
                          </p>
                          <p>{formatManilaDate(pay.payment_date)}</p>
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={pay.payment_status} />
                        </TableCell>
                        <TableCell className="text-right">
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
                            {pay.payment_status !== 'cancelled' && (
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
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>

        <Dialog open={recordOpen} onOpenChange={setRecordOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Record Payment Entry</DialogTitle>
              <DialogDescription>
                Log a walk-in or digital payment via the atomic ledger RPC.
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
                    <Select
                      value={field.value}
                      onValueChange={(nextTicketId) => {
                        field.onChange(nextTicketId)
                        const target = activeTickets.find((t) => t.ticket_id === nextTicketId)
                        if (target) {
                          const balance = getTicketPaymentSummary(target).payableRemaining
                          form.setValue('amount_php', balance, { shouldValidate: true })
                        }
                      }}
                    >
                      <SelectTrigger id="adm-pay-ticket">
                        <SelectValue placeholder="Select repair ticket" />
                      </SelectTrigger>
                      <SelectContent>
                        {activeTickets.map((t) => (
                          <SelectItem key={t.ticket_id} value={t.ticket_id}>
                            {t.ticket_id} — {t.customer_first_name} {t.customer_last_name}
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
      </Card>
    </div>
  )
}
