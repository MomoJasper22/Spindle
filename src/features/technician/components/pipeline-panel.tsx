'use client'

import * as React from 'react'
import {
  ArrowRight,
  ArrowUpDown,
  CalendarRange,
  Loader2,
  MapPin,
  Phone,
  Search,
  Wrench,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { EmptyState } from '@/components/shared/empty-state'
import { MultiSelectFilter, type MultiSelectOption } from '@/components/shared/multi-select-filter'
import { PaginationControls } from '@/components/shared/pagination-controls'
import { StatusBadge, TicketSourceBadge } from '@/components/shared/status-badge'
import { getApplianceDisplayName } from '@/lib/constants'
import { formatManilaDate, formatPHPhone, formatPHP, getManilaTodayISO, humanizeLabel } from '@/lib/formatters'
import { cn } from '@/lib/utils'
import type { TechnicianJobFilterKey } from '../actions/technician-query-actions'
import type { TechnicianJobItem } from '../lib/technician-jobs'
import type { WorkbenchSectionTab } from './diagnostic-drawer'

const JOB_FILTER_OPTIONS: readonly MultiSelectOption[] = [
  { value: 'active', label: 'Active' },
  { value: 'today', label: 'Today' },
  { value: 'needs_payment', label: 'Needs Payment' },
  { value: 'completed', label: 'Completed' },
  { value: 'collections', label: 'Collections' },
]

interface PipelinePanelProps {
  jobs: TechnicianJobItem[]
  totalCount: number
  page: number
  pageSize: number
  isFetching: boolean
  search: string
  onSearchChange: (value: string) => void
  selectedFilters: TechnicianJobFilterKey[]
  onFiltersChange: (next: TechnicianJobFilterKey[]) => void
  dateFrom: string
  onDateFromChange: (value: string) => void
  dateTo: string
  onDateToChange: (value: string) => void
  sortOrder: 'asc' | 'desc'
  onToggleSort: () => void
  onGenerate: () => void
  onPageChange: (nextPage: number) => void
  onSelectJob: (job: TechnicianJobItem, section?: WorkbenchSectionTab) => void
}

function getBillingBadge(job: TechnicianJobItem): { label: string; tone: string } {
  const { paymentSummary, ticket } = job
  if (paymentSummary.refundedPhp > 0) {
    return { label: `Refunded ${formatPHP(paymentSummary.refundedPhp)}`, tone: 'text-sky-700' }
  }
  if (paymentSummary.hasRefundPending) {
    return { label: `Refund Req ${formatPHP(paymentSummary.refundRequestedPhp)}`, tone: 'text-amber-700' }
  }
  if (ticket.status === 'cancelled') {
    return { label: 'Cancelled', tone: 'text-muted-foreground' }
  }
  if (paymentSummary.isSettled) {
    return { label: `Paid ${formatPHP(paymentSummary.verifiedPaid)}`, tone: 'text-emerald-700' }
  }
  if (paymentSummary.isCoveredByPending) {
    return { label: 'Pending verify', tone: 'text-amber-700' }
  }
  if (paymentSummary.hasFinalBill && paymentSummary.payableRemaining > 0) {
    return { label: `Collect ${formatPHP(paymentSummary.payableRemaining)}`, tone: 'text-orange-700' }
  }
  if (ticket.estimated_cost_php > 0) {
    return { label: `Est. ${formatPHP(ticket.estimated_cost_php)}`, tone: 'text-muted-foreground' }
  }
  return { label: 'Final bill needed', tone: 'text-muted-foreground' }
}

export function PipelinePanel({
  jobs,
  totalCount,
  page,
  pageSize,
  isFetching,
  search,
  onSearchChange,
  selectedFilters,
  onFiltersChange,
  dateFrom,
  onDateFromChange,
  dateTo,
  onDateToChange,
  sortOrder,
  onToggleSort,
  onGenerate,
  onPageChange,
  onSelectJob,
}: PipelinePanelProps) {
  const todayISO = getManilaTodayISO()
  const isCollectionsOnly =
    selectedFilters.length === 1 && selectedFilters[0] === 'collections'
  const defaultSection: WorkbenchSectionTab = isCollectionsOnly ? 'billing' : 'work'

  return (
    <Card>
      <CardContent standalone className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onGenerate()
          }}
          className="space-y-3 rounded-xl border border-border bg-muted/20 p-3"
        >
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            <div className="relative flex-1 min-w-0">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search ticket, customer, appliance, barangay..."
                aria-label="Search assigned jobs"
                className="pl-9 bg-card"
              />
            </div>

            <MultiSelectFilter
              label="Filters"
              allLabel="All Jobs"
              options={JOB_FILTER_OPTIONS}
              selected={selectedFilters}
              onChange={(next) => onFiltersChange(next as TechnicianJobFilterKey[])}
              className="w-full lg:w-52"
              ariaLabel="Filter jobs queue"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <CalendarRange className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span className="hidden sm:inline">Visit:</span>
              </span>
              <Input
                type="date"
                value={dateFrom}
                onChange={(e) => onDateFromChange(e.target.value)}
                aria-label="Visit date from"
                className="h-11 w-[calc(50%-0.75rem)] sm:w-36 bg-card text-xs"
              />
              <span className="text-xs text-muted-foreground">to</span>
              <Input
                type="date"
                value={dateTo}
                onChange={(e) => onDateToChange(e.target.value)}
                aria-label="Visit date to"
                className="h-11 w-[calc(50%-0.75rem)] sm:w-36 bg-card text-xs"
              />
              {(dateFrom || dateTo) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onDateFromChange('')
                    onDateToChange('')
                  }}
                  aria-label="Clear visit date range"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 lg:flex lg:items-center">
              <Button type="submit" disabled={isFetching} className="w-full lg:w-auto shrink-0">
                {isFetching ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Generate</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={onToggleSort}
                disabled={isFetching}
                title="Sort tasks by process sequence and schedule"
                className="w-full lg:w-auto shrink-0"
              >
                <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
                <span>{sortOrder === 'asc' ? 'Sequence Asc' : 'Sequence Desc'}</span>
              </Button>
            </div>
          </div>
        </form>

        {isFetching && jobs.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
            <span>Loading assigned jobs...</span>
          </div>
        ) : jobs.length === 0 ? (
          <EmptyState
            icon={Wrench}
            title="No matching jobs found"
            description="Adjust your checked job filters, visit date range, or search keyword and click Generate."
          />
        ) : (
          <>
            {/* Mobile Stacked Cards */}
            <div className="space-y-3 md:hidden">
              {jobs.map((job) => {
                const { ticket, appointment } = job
                const billing = getBillingBadge(job)
                const dateLabel =
                  job.visitDate === todayISO ? 'Today' : formatManilaDate(job.visitDate)
                const shortLocation =
                  [ticket.customer_address_barangay, ticket.customer_address_city]
                    .filter(Boolean)
                    .join(', ') || appointment?.service_address || 'Address on file'

                return (
                  <div
                    key={ticket.ticket_id}
                    className="rounded-xl border border-border bg-card p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-primary">
                          {dateLabel}
                          {appointment?.time_slot ? ` · ${appointment.time_slot}` : ''}
                        </p>
                        <p className="mt-0.5 text-base font-bold text-foreground truncate">
                          {ticket.customer_first_name} {ticket.customer_last_name}
                        </p>
                        <p className="text-xs font-medium text-foreground/85 truncate">
                          {getApplianceDisplayName(ticket)} &middot;{' '}
                          {humanizeLabel(ticket.service_type)}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {ticket.ticket_id} &middot; {ticket.appliance_model_number}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <StatusBadge status={ticket.status} />
                        <StatusBadge status={ticket.priority} showIcon={false} />
                        <TicketSourceBadge source={ticket.ticket_source} />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{shortLocation}</span>
                      </span>
                      {ticket.customer_phone && (
                        <a
                          href={`tel:${ticket.customer_phone.replace(/\s+/g, '')}`}
                          className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                        >
                          <Phone className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>{formatPHPhone(ticket.customer_phone)}</span>
                        </a>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
                      <span className={cn('text-xs font-semibold tabular-nums', billing.tone)}>
                        {billing.label}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => onSelectJob(job, defaultSection)}
                      >
                        <span>Open Job</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Desktop Fixed-Fit Table */}
            <div className="hidden md:block">
              <Table regionLabel="Assigned repair jobs and visit windows" className="table-fixed w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[22%]">Customer &amp; Location</TableHead>
                    <TableHead className="w-[17%]">Visit Window</TableHead>
                    <TableHead className="w-[24%]">Appliance &amp; Service</TableHead>
                    <TableHead className="w-[14%]">Stage</TableHead>
                    <TableHead className="w-[12%]">Billing</TableHead>
                    <TableHead className="w-[11%] text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {jobs.map((job) => {
                    const { ticket, appointment } = job
                    const billing = getBillingBadge(job)
                    const dateLabel =
                      job.visitDate === todayISO ? 'Today' : formatManilaDate(job.visitDate)
                    const shortLocation =
                      [ticket.customer_address_barangay, ticket.customer_address_city]
                        .filter(Boolean)
                        .join(', ') || appointment?.service_address || 'Address on file'

                    return (
                      <TableRow
                        key={ticket.ticket_id}
                        onClick={() => onSelectJob(job, defaultSection)}
                        className="cursor-pointer transition-colors hover:bg-muted/40"
                      >
                        <TableCell className="min-w-0">
                          <p
                            className="font-semibold text-foreground truncate"
                            title={`${ticket.customer_first_name} ${ticket.customer_last_name}`}
                          >
                            {ticket.customer_first_name} {ticket.customer_last_name}
                          </p>
                          <p className="text-xs text-muted-foreground truncate" title={shortLocation}>
                            {shortLocation}
                          </p>
                          {ticket.customer_phone && (
                            <a
                              href={`tel:${ticket.customer_phone.replace(/\s+/g, '')}`}
                              onClick={(e) => e.stopPropagation()}
                              className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                            >
                              <Phone className="h-3 w-3" aria-hidden="true" />
                              <span>{formatPHPhone(ticket.customer_phone)}</span>
                            </a>
                          )}
                        </TableCell>
                        <TableCell className="min-w-0">
                          <p className="font-semibold text-foreground truncate">{dateLabel}</p>
                          <p className="text-xs font-medium text-primary truncate">
                            {appointment?.time_slot ?? 'No slot set'}
                          </p>
                          {job.needsSlotConfirm && appointment && (
                            <div className="mt-1">
                              <StatusBadge status={appointment.appointment_status} />
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="min-w-0">
                          <p className="font-medium text-foreground truncate" title={getApplianceDisplayName(ticket)}>
                            {getApplianceDisplayName(ticket)}
                          </p>
                          <p className="text-xs text-muted-foreground truncate">
                            {ticket.appliance_name?.trim()
                              ? `${ticket.appliance_brand} ${ticket.appliance_category} · `
                              : ''}
                            {humanizeLabel(ticket.service_type)} &middot;{' '}
                            <span className="font-mono">{ticket.ticket_id}</span>
                          </p>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            <StatusBadge status={ticket.status} />
                            <StatusBadge status={ticket.priority} showIcon={false} />
                          </div>
                        </TableCell>
                        <TableCell className={cn('text-xs font-semibold tabular-nums truncate', billing.tone)}>
                          {billing.label}
                        </TableCell>
                        <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => onSelectJob(job, defaultSection)}
                          >
                            <span>Open Job</span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>

            <PaginationControls
              page={page}
              pageSize={pageSize}
              totalCount={totalCount}
              onPageChange={onPageChange}
              isLoading={isFetching}
              itemLabel="jobs"
            />
          </>
        )}
      </CardContent>
    </Card>
  )
}
