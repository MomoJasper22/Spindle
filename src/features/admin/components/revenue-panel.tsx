'use client'

import * as React from 'react'
import {
  ArrowDownUp,
  CalendarRange,
  CheckCircle2,
  CreditCard,
  Download,
  RotateCcw,
  TrendingUp,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import { EmptyState } from '@/components/shared/empty-state'
import { ScrollableList } from '@/components/shared/scrollable-list'
import {
  REVENUE_GRANULARITIES,
  SERVICE_TYPES,
  type RevenueGranularity,
} from '@/lib/constants'
import { formatManilaDate, formatPHP, getManilaTodayISO, humanizeLabel } from '@/lib/formatters'
import { cn } from '@/lib/utils'
import type { PaymentDetailView } from '@/types/database'

interface AdminRevenuePanelProps {
  payments: PaymentDetailView[]
}

type DatePreset = 'all' | 'today' | '7d' | '30d' | 'year' | 'custom'
type RevenueSortKey = 'period_desc' | 'period_asc' | 'revenue_desc' | 'revenue_asc'

interface RevenueBucket {
  key: string
  label: string
  grossTotal: number
  refundedTotal: number
  netTotal: number
  pendingTotal: number
  verifiedCount: number
  refundCount: number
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

const SERVICE_LABEL_MAP = new Map<string, string>(
  SERVICE_TYPES.map((s) => [s.value, s.label])
)

function parseISODateUTC(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1))
}

function shiftISO(iso: string, deltaDays: number): string {
  const dt = parseISODateUTC(iso)
  dt.setUTCDate(dt.getUTCDate() + deltaDays)
  return dt.toISOString().slice(0, 10)
}

function getPeriodBucket(
  paymentDate: string,
  granularity: RevenueGranularity
): { key: string; label: string } {
  const iso = paymentDate.slice(0, 10)
  const dt = parseISODateUTC(iso)

  if (granularity === 'days') {
    return { key: iso, label: formatManilaDate(iso) }
  }

  if (granularity === 'weeks') {
    const dayOfWeek = dt.getUTCDay()
    const diffToMonday = (dayOfWeek + 6) % 7
    const monday = new Date(dt)
    monday.setUTCDate(dt.getUTCDate() - diffToMonday)
    const sunday = new Date(monday)
    sunday.setUTCDate(monday.getUTCDate() + 6)

    return {
      key: monday.toISOString().slice(0, 10),
      label: `${SHORT_DATE_FORMATTER.format(monday)} – ${SHORT_DATE_FORMATTER.format(sunday)}, ${sunday.getUTCFullYear()}`,
    }
  }

  if (granularity === 'months') {
    return { key: iso.slice(0, 7), label: MONTH_FORMATTER.format(dt) }
  }

  const yearKey = iso.slice(0, 4)
  return { key: yearKey, label: yearKey }
}

function isSettledRevenueStatus(status: PaymentDetailView['payment_status']): boolean {
  return status === 'verified' || status === 'refund_requested' || status === 'refunded'
}

export function AdminRevenuePanel({ payments }: AdminRevenuePanelProps) {
  const todayISO = getManilaTodayISO()
  const [preset, setPreset] = React.useState<DatePreset>('all')
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [granularity, setGranularity] = React.useState<RevenueGranularity>('months')
  const [sortBy, setSortBy] = React.useState<RevenueSortKey>('period_desc')

  function applyPreset(nextPreset: DatePreset) {
    setPreset(nextPreset)
    if (nextPreset === 'all') {
      setDateFrom('')
      setDateTo('')
    } else if (nextPreset === 'today') {
      setDateFrom(todayISO)
      setDateTo(todayISO)
      setGranularity('days')
    } else if (nextPreset === '7d') {
      setDateFrom(shiftISO(todayISO, -6))
      setDateTo(todayISO)
      setGranularity('days')
    } else if (nextPreset === '30d') {
      setDateFrom(shiftISO(todayISO, -29))
      setDateTo(todayISO)
      setGranularity('weeks')
    } else if (nextPreset === 'year') {
      setDateFrom(`${todayISO.slice(0, 4)}-01-01`)
      setDateTo(todayISO)
      setGranularity('months')
    }
  }

  const scopedPayments = React.useMemo(() => {
    return payments.filter((p) => {
      const pDate = p.payment_date.slice(0, 10)
      if (dateFrom && pDate < dateFrom) return false
      if (dateTo && pDate > dateTo) return false
      return true
    })
  }, [payments, dateFrom, dateTo])

  const settledPayments = React.useMemo(
    () => scopedPayments.filter((p) => isSettledRevenueStatus(p.payment_status)),
    [scopedPayments]
  )
  const pendingPayments = scopedPayments.filter((p) => p.payment_status === 'pending_verification')
  const refundedPayments = scopedPayments.filter((p) => p.payment_status === 'refunded')

  const grossRevenue = settledPayments.reduce((sum, p) => sum + Number(p.amount_php), 0)
  const totalRefunded = refundedPayments.reduce(
    (sum, p) => sum + Number(p.refund_amount_php ?? 0),
    0
  )
  const netRevenue = Math.max(0, grossRevenue - totalRefunded)
  const pendingRevenue = pendingPayments.reduce((sum, p) => sum + Number(p.amount_php), 0)

  const buckets = React.useMemo(() => {
    const map = new Map<string, RevenueBucket>()
    for (const p of scopedPayments) {
      if (p.payment_status === 'cancelled' || p.payment_status === 'expired') continue
      const bucketInfo = getPeriodBucket(p.payment_date, granularity)
      const entry = map.get(bucketInfo.key) ?? {
        key: bucketInfo.key,
        label: bucketInfo.label,
        grossTotal: 0,
        refundedTotal: 0,
        netTotal: 0,
        pendingTotal: 0,
        verifiedCount: 0,
        refundCount: 0,
      }

      const amt = Number(p.amount_php)
      if (isSettledRevenueStatus(p.payment_status)) {
        entry.grossTotal += amt
        entry.verifiedCount += 1
        if (p.payment_status === 'refunded') {
          const refAmt = Number(p.refund_amount_php ?? 0)
          entry.refundedTotal += refAmt
          entry.refundCount += 1
        }
        entry.netTotal = Math.max(0, entry.grossTotal - entry.refundedTotal)
      } else if (p.payment_status === 'pending_verification') {
        entry.pendingTotal += amt
      }

      map.set(bucketInfo.key, entry)
    }

    const list = Array.from(map.values())
    list.sort((a, b) => {
      if (sortBy === 'period_desc') return b.key.localeCompare(a.key)
      if (sortBy === 'period_asc') return a.key.localeCompare(b.key)
      if (sortBy === 'revenue_desc') return b.netTotal - a.netTotal
      return a.netTotal - b.netTotal
    })
    return list
  }, [scopedPayments, granularity, sortBy])

  const methodBreakdown = React.useMemo(() => {
    const map = new Map<string, { method: string; net: number; count: number }>()
    for (const p of settledPayments) {
      const method = p.payment_method || 'Online'
      const net =
        Number(p.amount_php) -
        (p.payment_status === 'refunded' ? Number(p.refund_amount_php ?? 0) : 0)
      const current = map.get(method) ?? { method, net: 0, count: 0 }
      current.net += net
      current.count += 1
      map.set(method, current)
    }
    return Array.from(map.values()).sort((a, b) => b.net - a.net)
  }, [settledPayments])

  const serviceBreakdown = React.useMemo(() => {
    const map = new Map<string, { service: string; net: number; count: number }>()
    for (const p of settledPayments) {
      const key = p.service_type ?? 'other'
      const label = SERVICE_LABEL_MAP.get(key) ?? humanizeLabel(key)
      const net =
        Number(p.amount_php) -
        (p.payment_status === 'refunded' ? Number(p.refund_amount_php ?? 0) : 0)
      const current = map.get(label) ?? { service: label, net: 0, count: 0 }
      current.net += net
      current.count += 1
      map.set(label, current)
    }
    return Array.from(map.values()).sort((a, b) => b.net - a.net)
  }, [settledPayments])

  function handleExportRevenueCsv() {
    const header = [
      'Period',
      'Settled Count',
      'Gross Collected (PHP)',
      'Refunded (PHP)',
      'Net Revenue (PHP)',
      'Pending Verification (PHP)',
    ]
    const rows = buckets.map((b) => [
      b.label,
      String(b.verifiedCount),
      b.grossTotal.toFixed(2),
      b.refundedTotal.toFixed(2),
      b.netTotal.toFixed(2),
      b.pendingTotal.toFixed(2),
    ])
    const csv = [header, ...rows]
      .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `spindle-revenue-${granularity}-${todayISO}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      {/* Unified Date Range & Period Breakdown Toolbar */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Date Range &amp; Period Breakdown</span>
            </CardTitle>
            <CardDescription>
              Select a preset or custom date range to analyze collected revenue, refunds, and pending verifications.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={buckets.length === 0}
            onClick={handleExportRevenueCsv}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Export Revenue CSV</span>
          </Button>
        </CardHeader>

        <CardContent className="space-y-5">
          {/* Unified Date Range Controls */}
          <div className="space-y-3 rounded-xl border border-border bg-muted/25 p-4">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'all', label: 'All Time' },
                  { key: 'today', label: 'Today' },
                  { key: '7d', label: 'Last 7 Days' },
                  { key: '30d', label: 'Last 30 Days' },
                  { key: 'year', label: 'This Year' },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => applyPreset(item.key)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                    preset === item.key
                      ? 'border-primary bg-primary text-white shadow-xs'
                      : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor="rev-from" className="text-xs flex items-center gap-1">
                  <CalendarRange className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>Date From</span>
                </Label>
                <Input
                  id="rev-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setPreset('custom')
                    setDateFrom(e.target.value)
                  }}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="rev-to" className="text-xs">
                  Date To
                </Label>
                <Input
                  id="rev-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setPreset('custom')
                    setDateTo(e.target.value)
                  }}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="rev-granularity" className="text-xs">
                  Group Range By
                </Label>
                <Select
                  value={granularity}
                  onValueChange={(val) => setGranularity(val as RevenueGranularity)}
                >
                  <SelectTrigger id="rev-granularity">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REVENUE_GRANULARITIES.map((g) => (
                      <SelectItem key={g} value={g}>
                        {g === 'days'
                          ? 'Daily'
                          : g === 'weeks'
                            ? 'Weekly'
                            : g === 'months'
                              ? 'Monthly'
                              : 'Yearly'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="rev-sort" className="text-xs flex items-center gap-1">
                  <ArrowDownUp className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>Sort</span>
                </Label>
                <Select value={sortBy} onValueChange={(v) => setSortBy(v as RevenueSortKey)}>
                  <SelectTrigger id="rev-sort">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="period_desc">Newest Period First</SelectItem>
                    <SelectItem value="period_asc">Oldest Period First</SelectItem>
                    <SelectItem value="revenue_desc">Highest Net Revenue</SelectItem>
                    <SelectItem value="revenue_asc">Lowest Net Revenue</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Revenue KPIs */}
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent standalone className="p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Net Revenue</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                </div>
                <p className="mt-1.5 font-heading text-2xl font-bold tabular-nums text-emerald-700">
                  {formatPHP(netRevenue)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Gross collected minus processed refunds
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent standalone className="p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Gross Collected</span>
                  <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" />
                </div>
                <p className="mt-1.5 font-heading text-2xl font-bold tabular-nums text-foreground">
                  {formatPHP(grossRevenue)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {settledPayments.length} settled transactions
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent standalone className="p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Total Refunded</span>
                  <RotateCcw className="h-4 w-4 text-sky-600" aria-hidden="true" />
                </div>
                <p className="mt-1.5 font-heading text-2xl font-bold tabular-nums text-sky-700">
                  {formatPHP(totalRefunded)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {refundedPayments.length} refunded (non-refundable fee retained)
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent standalone className="p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    Pending Verification
                  </span>
                  <TrendingUp className="h-4 w-4 text-amber-600" aria-hidden="true" />
                </div>
                <p className="mt-1.5 font-heading text-2xl font-bold tabular-nums text-amber-700">
                  {formatPHP(pendingRevenue)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {pendingPayments.length} pending entries
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Period Breakdown Table */}
          {buckets.length === 0 ? (
            <EmptyState
              icon={TrendingUp}
              title="No revenue records in this date range"
              description="Adjust your From / To date range to view revenue periods."
            />
          ) : (
            <ScrollableList regionLabel="Revenue breakdown by period" maxHeightClassName="max-h-96" className="pr-1">
              <Table regionLabel="Revenue summary by selected date grouping">
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead>Settled</TableHead>
                    <TableHead>Gross (PHP)</TableHead>
                    <TableHead>Refunded (PHP)</TableHead>
                    <TableHead>Pending (PHP)</TableHead>
                    <TableHead className="text-right">Net Revenue (PHP)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {buckets.map((bucket) => (
                    <TableRow key={bucket.key}>
                      <TableCell className="font-medium text-foreground">{bucket.label}</TableCell>
                      <TableCell className="text-xs text-muted-foreground tabular-nums">
                        {bucket.verifiedCount}
                        {bucket.refundCount > 0 ? ` (${bucket.refundCount} refunded)` : ''}
                      </TableCell>
                      <TableCell className="tabular-nums text-foreground">
                        {formatPHP(bucket.grossTotal)}
                      </TableCell>
                      <TableCell className="tabular-nums text-sky-700">
                        {bucket.refundedTotal > 0 ? `- ${formatPHP(bucket.refundedTotal)}` : '—'}
                      </TableCell>
                      <TableCell className="tabular-nums text-amber-700">
                        {bucket.pendingTotal > 0 ? formatPHP(bucket.pendingTotal) : '—'}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-emerald-700">
                        {formatPHP(bucket.netTotal)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollableList>
          )}
        </CardContent>
      </Card>

      {/* Channel & Service Breakdown */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Net Revenue by Payment Channel</CardTitle>
            <CardDescription>Distribution across GCash, Maya, QR Ph, Cards, Bank &amp; Cash.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {methodBreakdown.length === 0 ? (
              <p className="text-sm text-muted-foreground">No settled payments in selected range.</p>
            ) : (
              methodBreakdown.map((item) => {
                const pct = netRevenue > 0 ? Math.round((item.net / netRevenue) * 100) : 0
                return (
                  <div key={item.method} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-foreground">
                        {item.method} ({item.count})
                      </span>
                      <span className="font-semibold tabular-nums text-foreground">
                        {formatPHP(item.net)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Net Revenue by Service Type</CardTitle>
            <CardDescription>Diagnostic, Repair, Maintenance Cleaning &amp; Installation.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {serviceBreakdown.length === 0 ? (
              <p className="text-sm text-muted-foreground">No settled payments in selected range.</p>
            ) : (
              serviceBreakdown.map((item) => {
                const pct = netRevenue > 0 ? Math.round((item.net / netRevenue) * 100) : 0
                return (
                  <div key={item.service} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-foreground">
                        {item.service} ({item.count})
                      </span>
                      <span className="font-semibold tabular-nums text-foreground">
                        {formatPHP(item.net)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-emerald-600" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
