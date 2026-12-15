'use client'

import * as React from 'react'
import dynamic from 'next/dynamic'
import { toast, useInitialToast } from '@/lib/toast'
import {
  getTechnicianJobByIdAction,
  searchTechnicianJobsAction,
  type TechnicianJobFilterKey,
} from '../actions/technician-query-actions'
import type { TechnicianJobItem } from '../lib/technician-jobs'
import { PipelinePanel } from './pipeline-panel'
import type { WorkbenchSectionTab } from './diagnostic-drawer'

const PAGE_SIZE = 10

const JobWorkbenchDrawer = dynamic(
  () => import('./diagnostic-drawer').then((m) => m.JobWorkbenchDrawer),
  { ssr: false }
)

interface TechnicianJobsViewProps {
  initialFilters?: TechnicianJobFilterKey[]
  initialTicketId?: string | null
  initialDrawerSection?: WorkbenchSectionTab
  initialNotice?: { type: 'error' | 'success'; message: string } | null
}

export function TechnicianJobsView({
  initialFilters = ['active'],
  initialTicketId = null,
  initialDrawerSection = 'work',
  initialNotice = null,
}: TechnicianJobsViewProps) {
  const [search, setSearch] = React.useState('')
  const [selectedFilters, setSelectedFilters] =
    React.useState<TechnicianJobFilterKey[]>(initialFilters)
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [sortOrder, setSortOrder] = React.useState<'asc' | 'desc'>('asc')

  const [jobs, setJobs] = React.useState<TechnicianJobItem[]>([])
  const [totalCount, setTotalCount] = React.useState(0)
  const [page, setPage] = React.useState(1)
  const [isFetching, setIsFetching] = React.useState(true)

  const [selectedJob, setSelectedJob] = React.useState<TechnicianJobItem | null>(null)
  const [drawerSection, setDrawerSection] =
    React.useState<WorkbenchSectionTab>(initialDrawerSection)

  useInitialToast(initialNotice)

  const runSearch = React.useCallback(
    async (
      nextPage = 1,
      overrides?: {
        sortOrder?: 'asc' | 'desc'
        filters?: TechnicianJobFilterKey[]
        dateFrom?: string
        dateTo?: string
        query?: string
      }
    ) => {
      const activeFrom = overrides?.dateFrom ?? dateFrom
      const activeTo = overrides?.dateTo ?? dateTo
      if (activeFrom && activeTo && activeFrom > activeTo) {
        toast.error('Start visit date cannot be after end visit date.')
        return
      }
      setIsFetching(true)
      try {
        const res = await searchTechnicianJobsAction({
          query: overrides?.query ?? search,
          filters: overrides?.filters ?? selectedFilters,
          dateFrom: activeFrom,
          dateTo: activeTo,
          sortOrder: overrides?.sortOrder ?? sortOrder,
          page: nextPage,
          pageSize: PAGE_SIZE,
        })
        setJobs(res.jobs)
        setTotalCount(res.totalCount)
        setPage(res.page)
      } catch {
        toast.error('Failed to load jobs.')
      } finally {
        setIsFetching(false)
      }
    },
    [search, selectedFilters, dateFrom, dateTo, sortOrder]
  )

  React.useEffect(() => {
    let cancelled = false
    async function loadInitial() {
      try {
        const res = await searchTechnicianJobsAction({
          filters: initialFilters,
          sortOrder: 'asc',
          page: 1,
          pageSize: PAGE_SIZE,
        })
        if (cancelled) return
        setJobs(res.jobs)
        setTotalCount(res.totalCount)
        setPage(res.page)

        if (initialTicketId) {
          const onPage = res.jobs.find((j) => j.ticket.ticket_id === initialTicketId)
          if (onPage) {
            setSelectedJob(onPage)
          } else {
            const fetched = await getTechnicianJobByIdAction(initialTicketId)
            if (!cancelled && fetched) {
              setSelectedJob(fetched)
            }
          }
        }
      } catch {
        if (!cancelled) toast.error('Failed to load assigned jobs.')
      } finally {
        if (!cancelled) setIsFetching(false)
      }
    }
    void loadInitial()
    return () => {
      cancelled = true
    }
  }, [initialFilters, initialTicketId])

  function openJob(job: TechnicianJobItem, section: WorkbenchSectionTab = 'work') {
    setDrawerSection(section)
    setSelectedJob(job)
  }

  function handleToggleSort() {
    const nextSort: 'asc' | 'desc' = sortOrder === 'asc' ? 'desc' : 'asc'
    setSortOrder(nextSort)
    void runSearch(1, { sortOrder: nextSort })
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          My Jobs
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage visit schedules, diagnostics, final billing, and PayMongo or cash collections.
        </p>
      </div>

      <PipelinePanel
        jobs={jobs}
        totalCount={totalCount}
        page={page}
        pageSize={PAGE_SIZE}
        isFetching={isFetching}
        search={search}
        onSearchChange={setSearch}
        selectedFilters={selectedFilters}
        onFiltersChange={setSelectedFilters}
        dateFrom={dateFrom}
        onDateFromChange={setDateFrom}
        dateTo={dateTo}
        onDateToChange={setDateTo}
        sortOrder={sortOrder}
        onToggleSort={handleToggleSort}
        onGenerate={() => void runSearch(1)}
        onPageChange={(next) => void runSearch(next)}
        onSelectJob={openJob}
      />

      <JobWorkbenchDrawer
        job={selectedJob}
        open={Boolean(selectedJob)}
        initialSection={drawerSection}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedJob(null)
            void runSearch(page)
          }
        }}
      />
    </div>
  )
}
