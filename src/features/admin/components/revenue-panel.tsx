'use client'

import * as React from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarRange,
  CheckCircle2,
  CreditCard,
  Loader2,
  RotateCcw,
  Sparkles,
  TrendingUp,
  X,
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
import { MultiSelectFilter } from '@/components/shared/multi-select-filter'
import { PaginationControls } from '@/components/shared/pagination-controls'
import { toast } from '@/lib/toast'
import {
  PAYMENT_METHODS,
  REVENUE_GRANULARITIES,
  SERVICE_FEE_LABEL,
  SERVICE_TYPES,
  type RevenueGranularity,
} from '@/lib/constants'
import { formatManilaDate, formatPHP, humanizeLabel } from '@/lib/formatters'
import {
  generateAdminRevenueAction,
  type GenerateAdminRevenueResult,
  type RevenueSortColumn,
} from '../actions/admin-query-actions'

const PAGE_SIZE = 10

const MONTH_FORMATTER = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'UTC',
  year: 'numeric',
  month: 'short',
})

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
})

const SERVICE_LABEL_MAP = new Map<string, string>(
  SERVICE_TYPES.map((s) => [s.value, s.label])
)

const PAYMENT_METHOD_OPTIONS = PAYMENT_METHODS.map((method) => ({
  value: method,
  label: method,
}))

const SERVICE_TYPE_OPTIONS = SERVICE_TYPES.map((service) => ({
  value: service.value,
  label: service.label,
}))

function formatPeriodLabel(periodKey: string, granularity: RevenueGranularity): string {
  if (granularity === 'days') {
    return formatManilaDate(periodKey)
  }
  if (granularity === 'years') {
    return periodKey
  }
  if (granularity === 'months') {
    const [y, m] = periodKey.split('-').map(Number)
    const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, 1))
    return MONTH_FORMATTER.format(dt)
  }
  const [y, m, d] = periodKey.split('-').map(Number)
  const monday = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1))
  const sunday = new Date(monday)
  sunday.setUTCDate(monday.getUTCDate() + 6)
  return `${SHORT_DATE_FORMATTER.format(monday)} – ${SHORT_DATE_FORMATTER.format(sunday)}, ${sunday.getUTCFullYear()}`
}

function getGranularityLabel(g: RevenueGranularity): string {
  if (g === 'days') return 'Daily'
  if (g === 'weeks') return 'Weekly'
  if (g === 'months') return 'Monthly'
  return 'Yearly'
}

export function AdminRevenuePanel() {
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [granularity, setGranularity] = React.useState<RevenueGranularity>('months')
  const [paymentMethodFilters, setPaymentMethodFilters] = React.useState<string[]>([])
  const [serviceTypeFilters, setServiceTypeFilters] = React.useState<string[]>([])
  const [sortBy, setSortBy] = React.useState<RevenueSortColumn>('period')
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('desc')
  const [appliedGranularity, setAppliedGranularity] = React.useState<RevenueGranularity>('months')
  const [result, setResult] = React.useState<GenerateAdminRevenueResult | null>(null)
  const [hasGenerated, setHasGenerated] = React.useState(false)
  const [isLoading, setIsLoading] = React.useState(false)

  async function runGenerate(
    nextPage = 1,
    overrides?: { sortBy?: RevenueSortColumn; sortDir?: 'asc' | 'desc' }
  ) {
    if (!dateFrom && !dateTo) {
      toast.error('Select a start date, end date, or both before generating.')
      return
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      toast.error('Start date cannot be after end date.')
      return
    }

    const activeSortBy = overrides?.sortBy ?? sortBy
    const activeSortDir = overrides?.sortDir ?? sortDir
    setIsLoading(true)
    try {
      const res = await generateAdminRevenueAction({
        dateFrom,
        dateTo,
        granularity,
        paymentMethods: paymentMethodFilters,
        serviceTypes: serviceTypeFilters,
        sortBy: activeSortBy,
        sortDir: activeSortDir,
        page: nextPage,
        pageSize: PAGE_SIZE,
      })
      setResult(res)
      setAppliedGranularity(granularity)
      setHasGenerated(true)
    } catch {
      toast.error('Failed to generate revenue analytics.')
    } finally {
      setIsLoading(false)
    }
  }

  function handleSortColumn(col: RevenueSortColumn) {
    const nextDir: 'asc' | 'desc' =
      sortBy === col ? (sortDir === 'desc' ? 'asc' : 'desc') : col === 'payment_method' || col === 'service_type' ? 'asc' : 'desc'
    setSortBy(col)
    setSortDir(nextDir)
    if (hasGenerated) {
      void runGenerate(1, { sortBy: col, sortDir: nextDir })
    }
  }

  function handleClear() {
    setDateFrom('')
    setDateTo('')
    setGranularity('months')
    setPaymentMethodFilters([])
    setServiceTypeFilters([])
    setSortBy('period')
    setSortDir('desc')
    setResult(null)
    setHasGenerated(false)
  }

  function renderSortIcon(col: RevenueSortColumn) {
    if (sortBy !== col) {
      return <ArrowUpDown className="h-3 w-3 opacity-50 shrink-0" aria-hidden="true" />
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-primary shrink-0" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3 w-3 text-primary shrink-0" aria-hidden="true" />
    )
  }

  const hasAnyFilter =
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    paymentMethodFilters.length > 0 ||
    serviceTypeFilters.length > 0 ||
    hasGenerated

  const kpis = result?.kpis
  const rows = result?.rows ?? []

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Date Range &amp; Period Breakdown</span>
            </CardTitle>
            <CardDescription>
              Filter by date range, payment channel, and service type, then generate a sortable revenue breakdown.
            </CardDescription>
          </div>
          {hasAnyFilter && (
            <Button type="button" variant="outline" size="sm" onClick={handleClear}>
              <X className="h-4 w-4" aria-hidden="true" />
              <span>Reset</span>
            </Button>
          )}
        </CardHeader>

        <CardContent className="space-y-5">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void runGenerate(1)
            }}
            className="rounded-xl border border-border bg-muted/25 p-3.5 sm:p-4 space-y-3"
          >
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <div className="space-y-1">
                <Label htmlFor="rev-from" className="text-xs leading-5">
                  Date From
                </Label>
                <Input
                  id="rev-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="bg-card text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="rev-to" className="text-xs leading-5">
                  Date To
                </Label>
                <Input
                  id="rev-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="bg-card text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="rev-granularity" className="text-xs leading-5">
                  Breakdown
                </Label>
                <Select
                  value={granularity}
                  onValueChange={(v) => setGranularity(v as RevenueGranularity)}
                >
                  <SelectTrigger id="rev-granularity" className="bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REVENUE_GRANULARITIES.map((g) => (
                      <SelectItem key={g} value={g}>
                        {getGranularityLabel(g)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs leading-5">Payment Channel</Label>
                <MultiSelectFilter
                  label="Channels"
                  allLabel="All Channels"
                  options={PAYMENT_METHOD_OPTIONS}
                  selected={paymentMethodFilters}
                  onChange={setPaymentMethodFilters}
                  ariaLabel="Filter by payment channel"
                  triggerClassName="text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs leading-5">Service Type</Label>
                <MultiSelectFilter
                  label="Services"
                  allLabel="All Services"
                  options={SERVICE_TYPE_OPTIONS}
                  selected={serviceTypeFilters}
                  onChange={setServiceTypeFilters}
                  align="right"
                  ariaLabel="Filter by service type"
                  triggerClassName="text-xs"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-muted-foreground">
                Click any column header in the generated table to sort by period, payment channel, service type, or net revenue.
              </p>
              <Button type="submit" disabled={isLoading} className="w-full sm:w-auto shrink-0">
                {isLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Generate</span>
              </Button>
            </div>
          </form>

          {!hasGenerated || !result || !kpis ? (
            <EmptyState
              icon={CalendarRange}
              title="Select a date range and click Generate"
              description="Choose a start date, end date, payment channel, or service type filter above, then click Generate to calculate your breakdown."
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-xl border border-border bg-card p-3.5 sm:p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Net Revenue</span>
                    <TrendingUp className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  </div>
                  <p className="mt-1.5 font-heading text-xl sm:text-2xl font-bold text-foreground tabular-nums">
                    {formatPHP(kpis.net_revenue_php)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {kpis.settled_count} settled payment{kpis.settled_count === 1 ? '' : 's'}
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-card p-3.5 sm:p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Gross Collected</span>
                    <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden="true" />
                  </div>
                  <p className="mt-1.5 font-heading text-xl sm:text-2xl font-bold text-foreground tabular-nums">
                    {formatPHP(kpis.gross_collected_php)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {SERVICE_FEE_LABEL}: {formatPHP(kpis.non_refundable_service_fees_php)}
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-card p-3.5 sm:p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Refunded</span>
                    <RotateCcw className="h-4 w-4 text-sky-600" aria-hidden="true" />
                  </div>
                  <p className="mt-1.5 font-heading text-xl sm:text-2xl font-bold text-foreground tabular-nums">
                    {formatPHP(kpis.refunded_php)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {kpis.refunded_count} refunded payment{kpis.refunded_count === 1 ? '' : 's'}
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-card p-3.5 sm:p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Pending Verify</span>
                    <CreditCard className="h-4 w-4 text-amber-600" aria-hidden="true" />
                  </div>
                  <p className="mt-1.5 font-heading text-xl sm:text-2xl font-bold text-foreground tabular-nums">
                    {formatPHP(kpis.pending_verification_php)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {kpis.pending_count} awaiting verification
                  </p>
                </div>
              </div>

              {rows.length === 0 ? (
                <EmptyState
                  icon={TrendingUp}
                  title="No payments in selected range"
                  description="Adjust your date range, payment channel, or service type filters and click Generate."
                />
              ) : (
                <>
                  {/* Mobile cards (< md) */}
                  <div className="space-y-2.5 md:hidden">
                    {rows.map((row) => {
                      const periodLabel = formatPeriodLabel(row.period_key, appliedGranularity)
                      const serviceLabel =
                        SERVICE_LABEL_MAP.get(row.service_type) ?? humanizeLabel(row.service_type)
                      return (
                        <div
                          key={`${row.period_key}:${row.payment_method}:${row.service_type}`}
                          className="rounded-xl border border-border bg-card p-3.5 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-foreground">{periodLabel}</p>
                              <p className="text-xs text-muted-foreground truncate">
                                {row.payment_method} &middot; {serviceLabel}
                              </p>
                            </div>
                            <p className="font-heading text-sm font-bold text-emerald-700 tabular-nums shrink-0">
                              {formatPHP(row.net_php)}
                            </p>
                          </div>
                          <div className="grid grid-cols-3 gap-2 border-t border-border pt-2 text-[11px] tabular-nums">
                            <div>
                              <span className="text-muted-foreground block">Gross ({row.tx_count})</span>
                              <span className="font-semibold text-foreground">{formatPHP(row.gross_php)}</span>
                            </div>
                            <div>
                              <span className="text-muted-foreground block">Svc. Fee</span>
                              <span className="font-semibold text-foreground">{formatPHP(row.service_fee_php)}</span>
                            </div>
                            <div className="text-right">
                              <span className="text-muted-foreground block">Refunded</span>
                              <span className="font-semibold text-sky-700">
                                {row.refunded_php > 0 ? `- ${formatPHP(row.refunded_php)}` : '—'}
                              </span>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Desktop fixed-fit table (>= md, zero horizontal overflow) */}
                  <div className="hidden md:block">
                    <Table regionLabel="Revenue breakdown by period, channel, and service type" className="table-fixed w-full">
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[15%] px-2.5">
                            <button
                              type="button"
                              onClick={() => handleSortColumn('period')}
                              className="inline-flex items-center gap-1 font-semibold hover:text-foreground"
                            >
                              <span>Period</span>
                              {renderSortIcon('period')}
                            </button>
                          </TableHead>
                          <TableHead className="w-[17%] px-2.5">
                            <button
                              type="button"
                              onClick={() => handleSortColumn('payment_method')}
                              className="inline-flex items-center gap-1 font-semibold hover:text-foreground"
                            >
                              <span>Channel</span>
                              {renderSortIcon('payment_method')}
                            </button>
                          </TableHead>
                          <TableHead className="w-[19%] px-2.5">
                            <button
                              type="button"
                              onClick={() => handleSortColumn('service_type')}
                              className="inline-flex items-center gap-1 font-semibold hover:text-foreground"
                            >
                              <span>Service Type</span>
                              {renderSortIcon('service_type')}
                            </button>
                          </TableHead>
                          <TableHead className="w-[7%] px-2 text-right">
                            <button
                              type="button"
                              onClick={() => handleSortColumn('tx_count')}
                              className="ml-auto inline-flex items-center gap-1 font-semibold hover:text-foreground"
                            >
                              <span>Txns</span>
                              {renderSortIcon('tx_count')}
                            </button>
                          </TableHead>
                          <TableHead className="w-[10%] px-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleSortColumn('gross_php')}
                              className="ml-auto inline-flex items-center gap-1 font-semibold hover:text-foreground"
                            >
                              <span>Gross</span>
                              {renderSortIcon('gross_php')}
                            </button>
                          </TableHead>
                          <TableHead className="w-[10%] px-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleSortColumn('service_fee_php')}
                              className="ml-auto inline-flex items-center gap-1 font-semibold hover:text-foreground"
                            >
                              <span>Svc. Fee</span>
                              {renderSortIcon('service_fee_php')}
                            </button>
                          </TableHead>
                          <TableHead className="w-[10%] px-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleSortColumn('refunded_php')}
                              className="ml-auto inline-flex items-center gap-1 font-semibold hover:text-foreground"
                            >
                              <span>Refunded</span>
                              {renderSortIcon('refunded_php')}
                            </button>
                          </TableHead>
                          <TableHead className="w-[12%] px-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleSortColumn('net_php')}
                              className="ml-auto inline-flex items-center gap-1 font-semibold hover:text-foreground"
                            >
                              <span>Net</span>
                              {renderSortIcon('net_php')}
                            </button>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((row) => {
                          const periodLabel = formatPeriodLabel(row.period_key, appliedGranularity)
                          const serviceLabel =
                            SERVICE_LABEL_MAP.get(row.service_type) ?? humanizeLabel(row.service_type)
                          return (
                            <TableRow key={`${row.period_key}:${row.payment_method}:${row.service_type}`}>
                              <TableCell className="px-2.5 font-medium text-foreground truncate" title={periodLabel}>
                                {periodLabel}
                              </TableCell>
                              <TableCell className="px-2.5 text-xs text-foreground truncate" title={row.payment_method}>
                                {row.payment_method}
                              </TableCell>
                              <TableCell className="px-2.5 text-xs text-muted-foreground truncate" title={serviceLabel}>
                                {serviceLabel}
                              </TableCell>
                              <TableCell className="px-2 text-right text-xs text-muted-foreground tabular-nums">
                                {row.tx_count}
                              </TableCell>
                              <TableCell className="px-2.5 text-right text-xs tabular-nums text-foreground">
                                {formatPHP(row.gross_php)}
                              </TableCell>
                              <TableCell className="px-2.5 text-right text-xs tabular-nums text-muted-foreground">
                                {formatPHP(row.service_fee_php)}
                              </TableCell>
                              <TableCell className="px-2.5 text-right text-xs tabular-nums text-sky-700">
                                {row.refunded_php > 0 ? `- ${formatPHP(row.refunded_php)}` : '—'}
                              </TableCell>
                              <TableCell className="px-2.5 text-right text-xs font-semibold tabular-nums text-emerald-700">
                                {formatPHP(row.net_php)}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  <PaginationControls
                    page={result.page}
                    pageSize={PAGE_SIZE}
                    totalCount={result.totalCount}
                    onPageChange={(next) => void runGenerate(next)}
                    isLoading={isLoading}
                    itemLabel="breakdown rows"
                  />
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
