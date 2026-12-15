'use client'

import * as React from 'react'
import { useForm, Controller, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  AlertTriangle,
  CalendarDays,
  CreditCard,
  Filter,
  Loader2,
  Phone,
  Plus,
  Search,
  SlidersHorizontal,
  Smartphone,
  Store,
  UserCheck,
  Wrench,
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
import { Textarea } from '@/components/ui/textarea'
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog'
import { toast } from '@/lib/toast'
import { EmptyState } from '@/components/shared/empty-state'
import { MultiSelectFilter } from '@/components/shared/multi-select-filter'
import { PaginationControls } from '@/components/shared/pagination-controls'
import { SearchableCombobox, type ComboboxOption } from '@/components/shared/searchable-combobox'
import { StatusBadge, TicketSourceBadge } from '@/components/shared/status-badge'
import {
  PAYMENT_METHODS,
  REPAIR_PRIORITIES,
  REPAIR_STATUSES,
  SERVICE_BRANCHES,
  SERVICE_TYPES,
  TICKET_SOURCES,
  TICKET_SOURCE_LABELS,
  TIME_SLOTS,
  getApplianceDisplayName,
  getServiceBookingFeePhp,
  getServiceFullPricePhp,
  type PaymentMethod,
  type RepairPriority,
  type TicketSource,
} from '@/lib/constants'
import {
  formatFullName,
  formatManilaDate,
  formatPHP,
  getManilaTodayISO,
  humanizeLabel,
} from '@/lib/formatters'
import { PRIORITY_DEFINITIONS, computeRecommendedPriority } from '@/lib/priority'
import { cn } from '@/lib/utils'
import type {
  AppointmentDetailView,
  CustomerApplianceRow,
  PaymentDetailView,
  RepairDetailView,
  UserWithRole,
} from '@/types/database'
import { adminCreateRepairAction, adminUpdateRepairAction } from '../actions/admin-actions'
import {
  getCustomerDefaultAddressAction,
  getTicketDispatchContextAction,
  lookupActiveTechniciansAction,
  lookupCustomerAppliancesAction,
  lookupCustomersAction,
  searchAdminRepairsAction,
  type WorkflowViewTab,
} from '../actions/admin-query-actions'
import { adminCreateRepairSchema, type AdminCreateRepairInput } from '../schemas/admin-schemas'
import {
  TicketDispatchDrawer,
  type AdminDrawerTab,
  type BookedSlotItem,
} from './ticket-dispatch-drawer'

export type { WorkflowViewTab }

interface AdminRepairsPanelProps {
  initialStatusFilter?: string
  initialTicketId?: string | null
  initialView?: WorkflowViewTab
}

const PAGE_SIZE = 10

export function AdminRepairsPanel({
  initialStatusFilter = 'all',
  initialTicketId = null,
  initialView = 'all',
}: AdminRepairsPanelProps) {
  const todayISO = getManilaTodayISO()

  const [workflowTab, setWorkflowTab] = React.useState<WorkflowViewTab>(initialView)
  const [search, setSearch] = React.useState('')
  const [statusFilters, setStatusFilters] = React.useState<string[]>(() =>
    initialStatusFilter && initialStatusFilter !== 'all' ? [initialStatusFilter] : []
  )
  const [priorityFilters, setPriorityFilters] = React.useState<string[]>([])
  const [sourceFilters, setSourceFilters] = React.useState<string[]>([])
  const [branchFilters, setBranchFilters] = React.useState<string[]>([])
  const [dateFrom, setDateFrom] = React.useState('')
  const [dateTo, setDateTo] = React.useState('')
  const [mobileFiltersOpen, setMobileFiltersOpen] = React.useState(false)

  const [rows, setRows] = React.useState<RepairDetailView[]>([])
  const [appointmentsByTicket, setAppointmentsByTicket] = React.useState<
    Record<string, AppointmentDetailView>
  >({})
  const [totalCount, setTotalCount] = React.useState(0)
  const [page, setPage] = React.useState(1)
  const [hasSearched, setHasSearched] = React.useState(false)
  const [isFetching, setIsFetching] = React.useState(false)

  const [customerOptions, setCustomerOptions] = React.useState<ComboboxOption[]>([])
  const [isSearchingCustomers, setIsSearchingCustomers] = React.useState(false)
  const [customerAppliances, setCustomerAppliances] = React.useState<CustomerApplianceRow[]>([])
  const [customerDefaultAddress, setCustomerDefaultAddress] = React.useState('')
  const [isLoadingAppliances, setIsLoadingAppliances] = React.useState(false)
  const [technicians, setTechnicians] = React.useState<UserWithRole[]>([])

  const [createOpen, setCreateOpen] = React.useState(false)
  const [priorityOverridden, setPriorityOverridden] = React.useState(false)
  const [drawerTab, setDrawerTab] = React.useState<AdminDrawerTab>('dispatch')
  const [drawerContext, setDrawerContext] = React.useState<{
    ticket: RepairDetailView
    appointment: AppointmentDetailView | null
    payments: PaymentDetailView[]
    bookedSlots: BookedSlotItem[]
  } | null>(null)
  const [isPending, startTransition] = React.useTransition()

  const ensureTechniciansLoaded = React.useCallback(async () => {
    if (technicians.length > 0) return
    try {
      const list = await lookupActiveTechniciansAction('')
      setTechnicians(list)
    } catch {
      // ignore; drawer still opens
    }
  }, [technicians.length])

  async function runSearch(
    nextPage = 1,
    overrides?: {
      view?: WorkflowViewTab
      statuses?: string[]
      priorities?: string[]
      sources?: string[]
      branches?: string[]
      dateFrom?: string
      dateTo?: string
      query?: string
      ticketId?: string
    }
  ) {
    const activeFrom = overrides?.dateFrom ?? dateFrom
    const activeTo = overrides?.dateTo ?? dateTo
    if (activeFrom && activeTo && activeFrom > activeTo) {
      toast.error('Start date cannot be after end date.')
      return
    }
    setIsFetching(true)
    try {
      const res = await searchAdminRepairsAction({
        query: overrides?.query ?? search,
        view: overrides?.view ?? workflowTab,
        statuses: overrides?.statuses ?? statusFilters,
        priorities: overrides?.priorities ?? priorityFilters,
        sources: overrides?.sources ?? sourceFilters,
        branches: overrides?.branches ?? branchFilters,
        dateFrom: activeFrom,
        dateTo: activeTo,
        ticketId: overrides?.ticketId,
        page: nextPage,
        pageSize: PAGE_SIZE,
      })
      setRows(res.rows)
      setAppointmentsByTicket(res.appointmentsByTicket)
      setTotalCount(res.totalCount)
      setPage(res.page)
      setHasSearched(true)
    } catch {
      toast.error('Failed to search repair tickets.')
    } finally {
      setIsFetching(false)
    }
  }

  const openDrawer = React.useCallback(
    async (ticketId: string, tab: AdminDrawerTab) => {
      setDrawerTab(tab)
      try {
        const [ctx] = await Promise.all([
          getTicketDispatchContextAction(ticketId),
          ensureTechniciansLoaded(),
        ])
        if (ctx.ticket) {
          setDrawerContext({
            ticket: ctx.ticket,
            appointment: ctx.appointment,
            payments: ctx.payments,
            bookedSlots: ctx.bookedSlots,
          })
        } else {
          toast.error(`Ticket ${ticketId} could not be loaded.`)
        }
      } catch {
        toast.error('Failed to load ticket workspace.')
      }
    },
    [ensureTechniciansLoaded]
  )

  React.useEffect(() => {
    const hasDeepLink =
      Boolean(initialTicketId) ||
      initialView !== 'all' ||
      Boolean(initialStatusFilter && initialStatusFilter !== 'all')
    if (!hasDeepLink) return

    let cancelled = false
    async function loadInitial() {
      setIsFetching(true)
      try {
        const res = await searchAdminRepairsAction({
          view: initialView,
          statuses: initialStatusFilter && initialStatusFilter !== 'all' ? [initialStatusFilter] : [],
          ticketId: initialTicketId ?? undefined,
          page: 1,
          pageSize: PAGE_SIZE,
        })
        if (!cancelled) {
          setRows(res.rows)
          setAppointmentsByTicket(res.appointmentsByTicket)
          setTotalCount(res.totalCount)
          setPage(res.page)
          setHasSearched(true)
        }
        if (initialTicketId && !cancelled) {
          await openDrawer(initialTicketId, 'dispatch')
        }
      } catch {
        if (!cancelled) toast.error('Failed to load repair tickets.')
      } finally {
        if (!cancelled) setIsFetching(false)
      }
    }
    void loadInitial()
    return () => {
      cancelled = true
    }
  }, [initialTicketId, initialView, initialStatusFilter, openDrawer])

  const handleCustomerSearch = React.useCallback(async (query: string) => {
    setIsSearchingCustomers(true)
    try {
      const opts = await lookupCustomersAction(query)
      setCustomerOptions(opts)
    } catch {
      setCustomerOptions([])
    } finally {
      setIsSearchingCustomers(false)
    }
  }, [])

  const defaultServiceType = 'repair' as const
  const createForm = useForm<AdminCreateRepairInput>({
    resolver: zodResolver(adminCreateRepairSchema) as never,
    mode: 'onBlur',
    defaultValues: {
      customer_id: '',
      appliance_id: '',
      service_type: defaultServiceType,
      ticket_source: 'walk_in',
      is_urgent_safety: false,
      priority: 'normal',
      issue_description: '',
      scheduled_date: todayISO,
      time_slot: TIME_SLOTS[0],
      remarks: '',
      technician_id: '',
      estimated_cost_php: getServiceFullPricePhp(defaultServiceType),
      final_cost_php: null,
      initial_payment_mode: 'none',
      initial_payment_amount: 0,
      initial_payment_method: 'Cash',
      initial_payment_reference_no: '',
      initial_payment_remarks: '',
      verify_initial_payment: true,
    },
  })

  const selectedCustomerId = useWatch({ control: createForm.control, name: 'customer_id' })
  const selectedApplianceId = useWatch({ control: createForm.control, name: 'appliance_id' })
  const watchedServiceType = useWatch({ control: createForm.control, name: 'service_type' })
  const watchedScheduledDate = useWatch({ control: createForm.control, name: 'scheduled_date' })
  const watchedIssue = useWatch({ control: createForm.control, name: 'issue_description' })
  const watchedUrgentSafety = useWatch({ control: createForm.control, name: 'is_urgent_safety' })
  const watchedEstimatedCost = useWatch({ control: createForm.control, name: 'estimated_cost_php' })
  const watchedFinalCost = useWatch({ control: createForm.control, name: 'final_cost_php' })
  const watchedPaymentMode = useWatch({ control: createForm.control, name: 'initial_payment_mode' })
  const watchedPaymentMethod = useWatch({ control: createForm.control, name: 'initial_payment_method' })
  const watchedPaymentAmount = useWatch({ control: createForm.control, name: 'initial_payment_amount' })

  const selectedAppliance = React.useMemo(
    () => customerAppliances.find((a) => a.appliance_id === selectedApplianceId) ?? null,
    [customerAppliances, selectedApplianceId]
  )

  const applianceOptions: ComboboxOption[] = React.useMemo(
    () =>
      customerAppliances.map((a) => ({
        value: a.appliance_id,
        label: `${getApplianceDisplayName(a)} (${a.model_number})`,
        sublabel: `${a.brand} · ${a.category} · SN: ${a.serial_number} · ${humanizeLabel(a.registration_status)}`,
        keywords: `${a.appliance_name ?? ''} ${a.brand} ${a.category} ${a.model_number} ${a.serial_number}`,
      })),
    [customerAppliances]
  )

  const priorityRecommendation = React.useMemo(
    () =>
      computeRecommendedPriority({
        applianceCategory: selectedAppliance?.category,
        serviceType: watchedServiceType,
        scheduledDate: watchedScheduledDate || todayISO,
        issueDescription: watchedIssue,
        isUrgentSafety: watchedUrgentSafety,
        todayISO,
      }),
    [
      selectedAppliance?.category,
      watchedServiceType,
      watchedScheduledDate,
      watchedIssue,
      watchedUrgentSafety,
      todayISO,
    ]
  )

  React.useEffect(() => {
    if (!priorityOverridden) {
      createForm.setValue('priority', priorityRecommendation.priority, { shouldValidate: false })
    }
  }, [priorityRecommendation.priority, priorityOverridden, createForm])

  const downPaymentAmount = getServiceBookingFeePhp(watchedServiceType)
  const fullServiceAmount = getServiceFullPricePhp(watchedServiceType)
  const ticketTotalEstimate =
    watchedFinalCost !== null && watchedFinalCost !== undefined && Number(watchedFinalCost) > 0
      ? Number(watchedFinalCost)
      : Number(watchedEstimatedCost || 0)

  function openCreate() {
    setPriorityOverridden(false)
    setCustomerAppliances([])
    setCustomerDefaultAddress('')
    void ensureTechniciansLoaded()
    createForm.reset({
      customer_id: '',
      appliance_id: '',
      service_type: 'repair',
      ticket_source: 'walk_in',
      is_urgent_safety: false,
      priority: 'normal',
      issue_description: '',
      scheduled_date: todayISO,
      time_slot: TIME_SLOTS[0],
      remarks: '',
      technician_id: '',
      estimated_cost_php: getServiceFullPricePhp('repair'),
      final_cost_php: null,
      initial_payment_mode: 'none',
      initial_payment_amount: 0,
      initial_payment_method: 'Cash',
      initial_payment_reference_no: '',
      initial_payment_remarks: '',
      verify_initial_payment: true,
    })
    setCreateOpen(true)
  }

  async function handleCustomerSelect(customerId: string) {
    createForm.setValue('customer_id', customerId, { shouldValidate: true })
    createForm.setValue('appliance_id', '', { shouldValidate: false })
    setCustomerDefaultAddress('')
    setIsLoadingAppliances(true)
    try {
      const [apps, addr] = await Promise.all([
        lookupCustomerAppliancesAction(customerId),
        getCustomerDefaultAddressAction(customerId),
      ])
      setCustomerAppliances(apps)
      setCustomerDefaultAddress(addr)
      createForm.setValue('appliance_id', apps[0]?.appliance_id ?? '', { shouldValidate: true })
    } catch {
      setCustomerAppliances([])
      setCustomerDefaultAddress('')
    } finally {
      setIsLoadingAppliances(false)
    }
  }

  function handleServiceTypeChange(nextType: AdminCreateRepairInput['service_type']) {
    createForm.setValue('service_type', nextType, { shouldValidate: true })
    const nextFull = getServiceFullPricePhp(nextType)
    createForm.setValue('estimated_cost_php', nextFull, { shouldValidate: true })
    if (watchedPaymentMode === 'down_payment') {
      createForm.setValue('initial_payment_amount', getServiceBookingFeePhp(nextType), {
        shouldValidate: true,
      })
    } else if (watchedPaymentMode === 'full_payment') {
      createForm.setValue('initial_payment_amount', nextFull, { shouldValidate: true })
    }
  }

  function handlePaymentModeChange(mode: AdminCreateRepairInput['initial_payment_mode']) {
    createForm.setValue('initial_payment_mode', mode, { shouldValidate: true })
    if (mode === 'none') {
      createForm.setValue('initial_payment_amount', 0, { shouldValidate: true })
    } else if (mode === 'down_payment') {
      createForm.setValue('initial_payment_amount', downPaymentAmount, { shouldValidate: true })
    } else if (mode === 'full_payment') {
      createForm.setValue(
        'initial_payment_amount',
        ticketTotalEstimate > 0 ? ticketTotalEstimate : fullServiceAmount,
        { shouldValidate: true }
      )
    }
  }

  function onCreateSubmit(values: AdminCreateRepairInput) {
    startTransition(async () => {
      const result = await adminCreateRepairAction(values)
      if (result.success) {
        setCreateOpen(false)
        toast.success(result.message)
        await runSearch(1)
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleCancelTicket(ticket: RepairDetailView) {
    startTransition(async () => {
      const result = await adminUpdateRepairAction({
        ticket_id: ticket.ticket_id,
        status: 'cancelled',
        priority: ticket.priority,
        ticket_source: ticket.ticket_source,
        is_urgent_safety: ticket.is_urgent_safety,
        diagnostic_notes: ticket.diagnostic_notes ?? '',
        estimated_cost_php: Number(ticket.estimated_cost_php ?? 0),
        final_cost_php: ticket.final_cost_php !== null ? Number(ticket.final_cost_php) : null,
      })
      if (result.success) {
        toast.success(`Cancelled ticket ${ticket.ticket_id}.`)
        if (hasSearched) await runSearch(page)
      } else {
        toast.error(result.error)
      }
    })
  }

  async function handleDrawerMutated() {
    const activeTicketId = drawerContext?.ticket.ticket_id
    if (activeTicketId) {
      const ctx = await getTicketDispatchContextAction(activeTicketId)
      if (ctx.ticket) {
        setDrawerContext({
          ticket: ctx.ticket,
          appointment: ctx.appointment,
          payments: ctx.payments,
          bookedSlots: ctx.bookedSlots,
        })
      }
    }
    if (hasSearched) {
      await runSearch(page)
    }
  }

  const activeFilterCount =
    (statusFilters.length > 0 ? 1 : 0) +
    (priorityFilters.length > 0 ? 1 : 0) +
    (sourceFilters.length > 0 ? 1 : 0) +
    (branchFilters.length > 0 ? 1 : 0) +
    (dateFrom || dateTo ? 1 : 0)

  return (
    <Card>
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Repairs &amp; Dispatch Board</CardTitle>
          <CardDescription>
            Unified operations queue for walk-in, phone, and app tickets — filter by date range, prioritize urgent jobs, dispatch technicians, and verify billing.
          </CardDescription>
        </div>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Create Ticket</span>
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Quick Workflow View Tabs */}
        <div
          role="tablist"
          aria-label="Ticket workflow stages"
          className="flex flex-nowrap items-center gap-1 overflow-x-auto rounded-xl border border-border bg-muted/40 p-1.5 spindle-scroll"
        >
          {(
            [
              { id: 'all', label: 'All Tickets' },
              { id: 'unassigned', label: 'Needs Dispatch' },
              { id: 'scheduled', label: 'Scheduled' },
              { id: 'in_progress', label: 'In Progress' },
              { id: 'awaiting_payment', label: 'Awaiting Payment' },
              { id: 'completed', label: 'Completed' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={workflowTab === tab.id}
              onClick={() => {
                setWorkflowTab(tab.id)
                if (hasSearched || tab.id !== 'all') {
                  void runSearch(1, { view: tab.id })
                }
              }}
              className={cn(
                'shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                workflowTab === tab.id
                  ? 'bg-card text-primary shadow-xs border border-border'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Filter & Date Range Toolbar */}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void runSearch(1)
          }}
          className="space-y-3 rounded-xl border border-border bg-muted/20 p-3"
        >
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search ticket, customer, tech, serial..."
                  aria-label="Search repair and dispatch board"
                  className="pl-9 bg-card"
                />
              </div>

              <Button
                type="button"
                variant={mobileFiltersOpen || activeFilterCount > 0 ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => setMobileFiltersOpen((prev) => !prev)}
                aria-expanded={mobileFiltersOpen}
                className="lg:hidden shrink-0"
              >
                <Filter className="h-4 w-4" aria-hidden="true" />
                <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
              </Button>
            </div>

            <div className={cn('grid grid-cols-2 gap-2 lg:flex lg:flex-wrap', !mobileFiltersOpen && 'hidden lg:flex')}>
              <MultiSelectFilter
                label="Status"
                allLabel="All Statuses"
                options={REPAIR_STATUSES.map((s) => ({ value: s, label: humanizeLabel(s) }))}
                selected={statusFilters}
                onChange={setStatusFilters}
                className="w-full lg:w-36"
                ariaLabel="Filter by status"
              />

              <MultiSelectFilter
                label="Priority"
                allLabel="All Priorities"
                options={REPAIR_PRIORITIES.map((p) => ({
                  value: p,
                  label: PRIORITY_DEFINITIONS[p].label,
                }))}
                selected={priorityFilters}
                onChange={setPriorityFilters}
                className="w-full lg:w-36"
                ariaLabel="Filter by priority"
              />

              <MultiSelectFilter
                label="Channel"
                allLabel="All Channels"
                options={TICKET_SOURCES.map((src) => ({
                  value: src,
                  label: TICKET_SOURCE_LABELS[src],
                }))}
                selected={sourceFilters}
                onChange={setSourceFilters}
                className="w-full lg:w-36"
                ariaLabel="Filter by intake source"
              />

              <MultiSelectFilter
                label="Branch"
                allLabel="All Branches"
                options={SERVICE_BRANCHES.map((b) => ({ value: b, label: b }))}
                selected={branchFilters}
                onChange={setBranchFilters}
                className="w-full lg:w-44"
                align="right"
                ariaLabel="Filter by branch"
              />
            </div>
          </div>

          {/* Date Range Filter + Search Button */}
          <div className="flex flex-col gap-2 border-t border-border/70 pt-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div className={cn('flex flex-wrap items-center gap-2', !mobileFiltersOpen && 'hidden lg:flex')}>
              <span className="inline-flex items-center gap-1.5 font-semibold text-muted-foreground mr-1">
                <CalendarDays className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>Visit Date Range:</span>
              </span>

              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  aria-label="Filter start date"
                  className="h-9 w-36 bg-card text-xs"
                />
                <span className="text-muted-foreground">to</span>
                <Input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label="Filter end date"
                  className="h-9 w-36 bg-card text-xs"
                />
              </div>

              {(dateFrom || dateTo) && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2 text-xs text-muted-foreground"
                  onClick={() => {
                    setDateFrom('')
                    setDateTo('')
                  }}
                >
                  Clear Dates
                </Button>
              )}
            </div>

            <Button type="submit" disabled={isFetching} className="w-full sm:w-auto shrink-0 sm:ml-auto">
              {isFetching ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Search</span>
            </Button>
          </div>
        </form>

        {!hasSearched ? (
          <EmptyState
            icon={Wrench}
            title="Search repair tickets"
            description="Select a date range, status, priority, channel, or branch — or leave filters blank and click Search to load tickets."
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No matching tickets"
            description="Try adjusting your date range, workflow tab, or search keywords."
          />
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {rows.map((t) => {
                const apt = appointmentsByTicket[t.ticket_id]
                const visitDate = apt?.scheduled_date ?? t.scheduled_date
                const timeSlot = apt?.time_slot ?? t.time_slot
                return (
                  <div key={t.ticket_id} className="rounded-xl border border-border bg-card p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-primary">
                            {t.ticket_id}
                          </span>
                          <TicketSourceBadge source={t.ticket_source} />
                        </div>
                        <p className="mt-1 font-semibold text-foreground">
                          {t.customer_first_name} {t.customer_last_name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {getApplianceDisplayName(t)} &middot; {t.service_branch || t.customer_branch || '—'}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <StatusBadge status={t.status} />
                        <StatusBadge status={t.priority} showIcon={false} />
                      </div>
                    </div>

                    <div className="text-xs text-muted-foreground space-y-1">
                      <p className="font-medium text-foreground">
                        {formatManilaDate(visitDate)}
                        {timeSlot ? ` · ${timeSlot}` : ''}
                      </p>
                      <p>
                        Tech:{' '}
                        {t.technician_first_name
                          ? `${t.technician_first_name} ${t.technician_last_name}`
                          : 'Unassigned'}
                      </p>
                    </div>

                    <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
                      <span className="tabular-nums font-semibold text-foreground">
                        {t.final_cost_php !== null
                          ? formatPHP(t.final_cost_php)
                          : formatPHP(t.estimated_cost_php)}{' '}
                        <span className="font-normal text-emerald-700">
                          (Paid {formatPHP(t.verified_paid_php)})
                        </span>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant={t.technician_id ? 'outline' : 'default'}
                        onClick={() => void openDrawer(t.ticket_id, t.technician_id ? 'repair' : 'dispatch')}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t.technician_id ? 'Manage' : 'Dispatch'}</span>
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="hidden md:block">
              <Table regionLabel="Unified repairs and dispatch table" className="table-fixed w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[15%] px-2">Ticket &amp; Visit</TableHead>
                    <TableHead className="w-[16%] px-2">Customer</TableHead>
                    <TableHead className="w-[18%] px-2">Appliance</TableHead>
                    <TableHead className="w-[14%] px-2">Dispatch</TableHead>
                    <TableHead className="w-[12%] px-2">Status</TableHead>
                    <TableHead className="w-[13%] px-2">Billing</TableHead>
                    <TableHead className="w-[12%] px-2 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((t) => {
                    const apt = appointmentsByTicket[t.ticket_id]
                    const visitDate = apt?.scheduled_date ?? t.scheduled_date
                    const timeSlot = apt?.time_slot ?? t.time_slot
                    const aptStatus = apt?.appointment_status ?? t.appointment_status
                    const address = apt?.service_address ?? t.service_address ?? t.service_branch ?? t.customer_branch
                    return (
                      <TableRow key={t.ticket_id}>
                        <TableCell className="px-2 py-2.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="font-mono text-xs font-semibold text-primary truncate">
                              {t.ticket_id}
                            </span>
                            <TicketSourceBadge source={t.ticket_source} />
                          </div>
                          <p className="mt-1 text-xs font-medium text-foreground truncate">
                            {formatManilaDate(visitDate)}
                          </p>
                          {timeSlot && (
                            <p className="text-[11px] text-primary truncate" title={timeSlot}>
                              {timeSlot}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="px-2 py-2.5 min-w-0">
                          <p
                            className="text-xs font-semibold text-foreground truncate"
                            title={`${t.customer_first_name} ${t.customer_last_name}`}
                          >
                            {t.customer_first_name} {t.customer_last_name}
                          </p>
                          <p className="text-[11px] text-muted-foreground truncate" title={address || undefined}>
                            {address || '—'}
                          </p>
                        </TableCell>
                        <TableCell className="px-2 py-2.5 min-w-0">
                          <p className="text-xs font-medium text-foreground truncate" title={getApplianceDisplayName(t)}>
                            {getApplianceDisplayName(t)}
                          </p>
                          <p
                            className="font-mono text-[11px] text-muted-foreground truncate"
                            title={`${t.appliance_brand} ${t.appliance_model_number}`}
                          >
                            {t.appliance_brand} {t.appliance_model_number}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground truncate">
                            {t.appliance_serial_number}
                          </p>
                        </TableCell>
                        <TableCell className="px-2 py-2.5 min-w-0">
                          {t.technician_first_name ? (
                            <div className="space-y-1 min-w-0">
                              <p
                                className="text-xs font-medium text-foreground truncate"
                                title={`${t.technician_first_name} ${t.technician_last_name}`}
                              >
                                {t.technician_first_name} {t.technician_last_name}
                              </p>
                              {aptStatus && <StatusBadge status={aptStatus} />}
                            </div>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={t.status === 'cancelled' || t.status === 'completed'}
                              onClick={() => void openDrawer(t.ticket_id, 'dispatch')}
                              className="h-7 px-2 text-xs border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100"
                            >
                              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Assign</span>
                            </Button>
                          )}
                        </TableCell>
                        <TableCell className="px-2 py-2.5">
                          <div className="flex flex-col items-start gap-1">
                            <StatusBadge status={t.status} />
                            <StatusBadge status={t.priority} showIcon={false} />
                          </div>
                        </TableCell>
                        <TableCell className="px-2 py-2.5 tabular-nums text-xs">
                          <p className="truncate">Est: {formatPHP(t.estimated_cost_php)}</p>
                          <p className="font-semibold truncate">
                            Final: {t.final_cost_php !== null ? formatPHP(t.final_cost_php) : '—'}
                          </p>
                          <p className="text-emerald-700 truncate">Paid: {formatPHP(t.verified_paid_php)}</p>
                        </TableCell>
                        <TableCell className="px-2 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void openDrawer(t.ticket_id, 'dispatch')}
                              className="h-8 px-2 text-xs"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Manage</span>
                            </Button>
                            {t.status !== 'cancelled' && t.status !== 'completed' && (
                              <ConfirmationDialog
                                trigger={
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 w-8 p-0"
                                    aria-label={`Cancel ${t.ticket_id}`}
                                  >
                                    <XCircle className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                                  </Button>
                                }
                                title={`Cancel repair ticket ${t.ticket_id}?`}
                                description="Marks this repair ticket and its active appointments as cancelled."
                                confirmLabel="Cancel Ticket"
                                isPending={isPending}
                                onConfirm={() => handleCancelTicket(t)}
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
              itemLabel="tickets"
            />
          </>
        )}
      </CardContent>

      {/* Unified Create Ticket Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create Ticket</DialogTitle>
            <DialogDescription>
              Log a walk-in, phone, or app-assisted ticket with priority classification, optional technician dispatch, estimated pricing, and initial payment.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={createForm.handleSubmit(onCreateSubmit)} className="space-y-4" noValidate>
            {/* Intake Channel Category */}
            <div className="space-y-1.5">
              <Label>Ticket Category / Channel</Label>
              <Controller
                name="ticket_source"
                control={createForm.control}
                render={({ field }) => (
                  <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Ticket intake category">
                    {(
                      [
                        { value: 'walk_in', label: 'Walk-in', icon: Store },
                        { value: 'phone', label: 'On the Phone', icon: Phone },
                        { value: 'app', label: 'On the App', icon: Smartphone },
                      ] as const
                    ).map((opt) => {
                      const Icon = opt.icon
                      const active = field.value === opt.value
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => field.onChange(opt.value as TicketSource)}
                          className={cn(
                            'flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors',
                            active
                              ? 'border-primary bg-primary-tint/70 text-primary ring-2 ring-primary/20'
                              : 'border-border bg-card text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                          )}
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{opt.label}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              />
            </div>

            {/* Searchable Customer & Appliance Comboboxes */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="adm-r-cust">
                  Customer <span className="text-destructive">*</span>
                </Label>
                <Controller
                  name="customer_id"
                  control={createForm.control}
                  render={({ field }) => (
                    <SearchableCombobox
                      id="adm-r-cust"
                      options={customerOptions}
                      value={field.value}
                      onValueChange={(val) => void handleCustomerSelect(val)}
                      onSearchChange={handleCustomerSearch}
                      isLoading={isSearchingCustomers}
                      placeholder="Search & select customer..."
                      searchPlaceholder="Search name, email, phone, or ID..."
                      emptyMessage="No active customers matched."
                    />
                  )}
                />
                {createForm.formState.errors.customer_id && (
                  <p role="alert" className="text-xs text-destructive">
                    {createForm.formState.errors.customer_id.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="adm-r-app">
                  Customer Appliance <span className="text-destructive">*</span>
                </Label>
                <Controller
                  name="appliance_id"
                  control={createForm.control}
                  render={({ field }) => (
                    <SearchableCombobox
                      id="adm-r-app"
                      options={applianceOptions}
                      value={field.value}
                      onValueChange={field.onChange}
                      isLoading={isLoadingAppliances}
                      disabled={!selectedCustomerId || isLoadingAppliances}
                      placeholder={
                        !selectedCustomerId
                          ? 'Select a customer first'
                          : isLoadingAppliances
                            ? 'Loading appliances...'
                            : customerAppliances.length > 0
                              ? 'Search & select appliance...'
                              : 'No registered appliances'
                      }
                      searchPlaceholder="Search brand, model, or serial..."
                      emptyMessage="No appliances registered for this customer."
                    />
                  )}
                />
                {createForm.formState.errors.appliance_id && (
                  <p role="alert" className="text-xs text-destructive">
                    {createForm.formState.errors.appliance_id.message}
                  </p>
                )}
              </div>
            </div>

            {/* Service Type, Priority & Safety Flag */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="adm-r-type">Service Type</Label>
                <Controller
                  name="service_type"
                  control={createForm.control}
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={(v) =>
                        handleServiceTypeChange(v as AdminCreateRepairInput['service_type'])
                      }
                    >
                      <SelectTrigger id="adm-r-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SERVICE_TYPES.map((st) => (
                          <SelectItem key={st.value} value={st.value}>
                            {st.label} (Est. {formatPHP(getServiceFullPricePhp(st.value))})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="adm-r-prio">Priority</Label>
                  {priorityOverridden && (
                    <button
                      type="button"
                      onClick={() => {
                        setPriorityOverridden(false)
                        createForm.setValue('priority', priorityRecommendation.priority)
                      }}
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      Reset to suggested ({priorityRecommendation.priority})
                    </button>
                  )}
                </div>
                <Controller
                  name="priority"
                  control={createForm.control}
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={(v) => {
                        setPriorityOverridden(true)
                        field.onChange(v as RepairPriority)
                      }}
                    >
                      <SelectTrigger id="adm-r-prio">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {REPAIR_PRIORITIES.map((p) => (
                          <SelectItem key={p} value={p}>
                            {PRIORITY_DEFINITIONS[p].label} — {PRIORITY_DEFINITIONS[p].slaTarget}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
            </div>

            <div className="rounded-xl border border-border bg-muted/30 p-3 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-foreground">
                  <span className="font-semibold">Suggested priority:</span>{' '}
                  <span className="font-bold uppercase text-primary">
                    {priorityRecommendation.priority}
                  </span>{' '}
                  — {priorityRecommendation.reason}
                </p>
              </div>
              <label className="flex items-center gap-2 cursor-pointer text-foreground">
                <Controller
                  name="is_urgent_safety"
                  control={createForm.control}
                  render={({ field }) => (
                    <Checkbox
                      checked={field.value}
                      onCheckedChange={(v) => field.onChange(v === true)}
                    />
                  )}
                />
                <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" aria-hidden="true" />
                <span className="font-medium">
                  Safety hazard or critical breakdown (sparks, burning smell, gas/water leak, commercial chiller)
                </span>
              </label>
            </div>

            {/* Schedule & Optional Immediate Dispatch */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="adm-r-date">Scheduled Date</Label>
                <Input
                  id="adm-r-date"
                  type="date"
                  min={todayISO}
                  {...createForm.register('scheduled_date')}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="adm-r-slot">Time Slot</Label>
                <Controller
                  name="time_slot"
                  control={createForm.control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="adm-r-slot">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TIME_SLOTS.map((slot) => (
                          <SelectItem key={slot} value={slot}>
                            {slot}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="adm-r-tech">Dispatch Technician</Label>
                <Controller
                  name="technician_id"
                  control={createForm.control}
                  render={({ field }) => (
                    <Select
                      value={field.value || '__unassigned__'}
                      onValueChange={(v) => field.onChange(v === '__unassigned__' ? '' : v)}
                    >
                      <SelectTrigger id="adm-r-tech">
                        <SelectValue placeholder="Leave unassigned" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__unassigned__">Leave unassigned (Queue)</SelectItem>
                        {technicians.map((tech) => (
                          <SelectItem key={tech.user_id} value={tech.user_id}>
                            {formatFullName(tech)} ({tech.branch_location || 'Unassigned'})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adm-r-issue">
                Issue Description <span className="text-destructive">*</span>
              </Label>
              <Textarea
                id="adm-r-issue"
                placeholder="Describe symptoms, error codes, or customer request..."
                {...createForm.register('issue_description')}
              />
              {createForm.formState.errors.issue_description && (
                <p role="alert" className="text-xs text-destructive">
                  {createForm.formState.errors.issue_description.message}
                </p>
              )}
            </div>

            <div className="rounded-xl border border-border bg-muted/25 p-3 text-xs">
              <p className="font-semibold text-foreground">Customer Profile Address</p>
              <p className="mt-1 text-muted-foreground">
                {selectedCustomerId
                  ? customerDefaultAddress || 'No home address recorded on this customer account.'
                  : 'Select a customer above to preview their home visit address.'}
              </p>
            </div>

            {/* Pricing & Initial Payment Details */}
            <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-heading text-sm font-bold text-foreground flex items-center gap-1.5">
                  <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>Estimated Pricing &amp; Initial Payment</span>
                </h3>
                <span className="text-[11px] text-muted-foreground">
                  Service Fee (Non-Refundable): {formatPHP(downPaymentAmount)} &middot; Base Full:{' '}
                  {formatPHP(fullServiceAmount)}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="adm-r-est">Estimated Price (PHP)</Label>
                  <Input
                    id="adm-r-est"
                    type="number"
                    step="0.01"
                    min="0"
                    {...createForm.register('estimated_cost_php', { valueAsNumber: true })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="adm-r-final">Agreed Final Price (optional)</Label>
                  <Input
                    id="adm-r-final"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Leave blank if pending checkup"
                    {...createForm.register('final_cost_php', {
                      setValueAs: (v) => (v === '' || v === null ? null : Number(v)),
                    })}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Collect Initial Payment Now (Optional)</Label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(
                    [
                      { id: 'none', label: 'No Payment Yet', sub: 'Collect later' },
                      {
                        id: 'down_payment',
                        label: 'Service Fee',
                        sub: `${formatPHP(downPaymentAmount)} (Non-refundable)`,
                      },
                      {
                        id: 'full_payment',
                        label: 'Full Payment',
                        sub: formatPHP(ticketTotalEstimate > 0 ? ticketTotalEstimate : fullServiceAmount),
                      },
                      { id: 'custom', label: 'Custom Amount', sub: 'Enter PHP' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => handlePaymentModeChange(mode.id)}
                      className={cn(
                        'rounded-xl border p-2.5 text-left transition-colors',
                        watchedPaymentMode === mode.id
                          ? 'border-primary bg-primary-tint/70 ring-2 ring-primary/20'
                          : 'border-border bg-card hover:bg-muted/50'
                      )}
                    >
                      <p className="text-xs font-semibold text-foreground">{mode.label}</p>
                      <p className="text-[11px] font-medium tabular-nums text-primary">{mode.sub}</p>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  The {formatPHP(downPaymentAmount)} service fee portion is non-refundable even on full upfront payments.
                </p>
              </div>

              {watchedPaymentMode !== 'none' && (
                <div className="space-y-3 border-t border-border pt-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="adm-r-pmethod">Method</Label>
                      <Controller
                        name="initial_payment_method"
                        control={createForm.control}
                        render={({ field }) => (
                          <Select
                            value={field.value ?? 'Cash'}
                            onValueChange={(v) => field.onChange(v as PaymentMethod)}
                          >
                            <SelectTrigger id="adm-r-pmethod">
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
                      <Label htmlFor="adm-r-pamt">Amount (PHP)</Label>
                      <Input
                        id="adm-r-pamt"
                        type="number"
                        step="0.01"
                        min="1"
                        {...createForm.register('initial_payment_amount', { valueAsNumber: true })}
                      />
                      {createForm.formState.errors.initial_payment_amount && (
                        <p role="alert" className="text-xs text-destructive">
                          {createForm.formState.errors.initial_payment_amount.message}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="adm-r-pref">
                        Reference No.{' '}
                        {watchedPaymentMethod !== 'Cash' && <span className="text-destructive">*</span>}
                      </Label>
                      <Input id="adm-r-pref" {...createForm.register('initial_payment_reference_no')} />
                      {createForm.formState.errors.initial_payment_reference_no && (
                        <p role="alert" className="text-xs text-destructive">
                          {createForm.formState.errors.initial_payment_reference_no.message}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 sm:items-center">
                    <Input
                      placeholder="Payment note (optional)"
                      aria-label="Initial payment remarks"
                      {...createForm.register('initial_payment_remarks')}
                    />
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <Controller
                        name="verify_initial_payment"
                        control={createForm.control}
                        render={({ field }) => (
                          <Checkbox
                            checked={Boolean(field.value)}
                            onCheckedChange={(v) => field.onChange(v === true)}
                          />
                        )}
                      />
                      <span>Mark payment as Verified immediately</span>
                    </label>
                  </div>
                </div>
              )}

              {/* Summary Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#141B29] px-3.5 py-2.5 text-xs text-[#F8F7F4]">
                <div>
                  <span className="text-slate-300">Estimated Total: </span>
                  <span className="font-bold tabular-nums">{formatPHP(ticketTotalEstimate)}</span>
                </div>
                <div>
                  <span className="text-slate-300">Initial Payment: </span>
                  <span className="font-bold tabular-nums text-teal-300">
                    {formatPHP(watchedPaymentMode === 'none' ? 0 : Number(watchedPaymentAmount || 0))}
                  </span>
                </div>
                <div>
                  <span className="text-slate-300">Remaining: </span>
                  <span className="font-bold tabular-nums">
                    {formatPHP(
                      Math.max(
                        0,
                        ticketTotalEstimate -
                        (watchedPaymentMode === 'none' ? 0 : Number(watchedPaymentAmount || 0))
                      )
                    )}
                  </span>
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>Create Ticket</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Unified Dispatch, Ticket, and Billing Slide-over Drawer */}
      <TicketDispatchDrawer
        ticket={drawerContext?.ticket ?? null}
        appointment={drawerContext?.appointment ?? null}
        payments={drawerContext?.payments ?? []}
        technicians={technicians}
        bookedSlots={drawerContext?.bookedSlots ?? []}
        open={Boolean(drawerContext?.ticket)}
        initialTab={drawerTab}
        onOpenChange={(open) => {
          if (!open) setDrawerContext(null)
        }}
        onMutated={() => void handleDrawerMutated()}
      />
    </Card>
  )
}
