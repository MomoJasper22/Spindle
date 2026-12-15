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
import { EmptyState } from '@/components/shared/empty-state'
import { FormBanner } from '@/components/shared/form-banner'
import { ScrollableList } from '@/components/shared/scrollable-list'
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
  formatAddress,
  formatFullName,
  formatManilaDate,
  formatPHP,
  getManilaTodayISO,
  humanizeLabel,
} from '@/lib/formatters'
import { PRIORITY_DEFINITIONS, PRIORITY_WEIGHT, computeRecommendedPriority } from '@/lib/priority'
import { cn } from '@/lib/utils'
import type {
  AppointmentDetailView,
  CustomerApplianceRow,
  PaymentDetailView,
  RepairDetailView,
  UserWithRole,
} from '@/types/database'
import { adminCreateRepairAction, adminUpdateRepairAction } from '../actions/admin-actions'
import { adminCreateRepairSchema, type AdminCreateRepairInput } from '../schemas/admin-schemas'
import { TicketDispatchDrawer, type AdminDrawerTab } from './ticket-dispatch-drawer'

interface AdminRepairsPanelProps {
  repairs: RepairDetailView[]
  appointments?: AppointmentDetailView[]
  payments?: PaymentDetailView[]
  users: UserWithRole[]
  appliances: CustomerApplianceRow[]
  initialStatusFilter?: string
  initialTicketId?: string | null
  initialView?: WorkflowViewTab
}

export type WorkflowViewTab =
  | 'all'
  | 'unassigned'
  | 'scheduled'
  | 'in_progress'
  | 'awaiting_payment'
  | 'completed'

type DateFilterMode = 'all' | 'single' | 'range'

function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return iso
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

function getSlotIndex(slot?: string | null): number {
  if (!slot) return TIME_SLOTS.length
  const idx = (TIME_SLOTS as readonly string[]).indexOf(slot)
  return idx === -1 ? TIME_SLOTS.length : idx
}

export function AdminRepairsPanel({
  repairs,
  appointments = [],
  payments = [],
  users,
  appliances,
  initialStatusFilter = 'all',
  initialTicketId = null,
  initialView = 'all',
}: AdminRepairsPanelProps) {
  const todayISO = getManilaTodayISO()

  const [workflowTab, setWorkflowTab] = React.useState<WorkflowViewTab>(initialView)
  const [search, setSearch] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState(initialStatusFilter)
  const [priorityFilter, setPriorityFilter] = React.useState('all')
  const [sourceFilter, setSourceFilter] = React.useState('all')
  const [branchFilter, setBranchFilter] = React.useState('all')
  const [dateMode, setDateMode] = React.useState<DateFilterMode>('all')
  const [singleDate, setSingleDate] = React.useState(todayISO)
  const [dateFrom, setDateFrom] = React.useState(todayISO)
  const [dateTo, setDateTo] = React.useState(addDaysISO(todayISO, 7))
  const [mobileFiltersOpen, setMobileFiltersOpen] = React.useState(false)

  const [createOpen, setCreateOpen] = React.useState(false)
  const [priorityOverridden, setPriorityOverridden] = React.useState(false)
  const [drawerTicketId, setDrawerTicketId] = React.useState<string | null>(initialTicketId)
  const [drawerTab, setDrawerTab] = React.useState<AdminDrawerTab>('dispatch')
  const [feedback, setFeedback] = React.useState<{ type: 'error' | 'success'; message: string } | null>(
    null
  )
  const [isPending, startTransition] = React.useTransition()

  const customers = React.useMemo(
    () => users.filter((u) => u.user_type_id === 'UTP-CUST' && u.is_active),
    [users]
  )
  const technicians = React.useMemo(
    () => users.filter((u) => u.user_type_id === 'UTP-TECH' && u.is_active),
    [users]
  )

  const appointmentByTicket = React.useMemo(() => {
    const map = new Map<string, AppointmentDetailView>()
    for (const apt of appointments) {
      const existing = map.get(apt.ticket_id)
      if (!existing || (existing.appointment_status === 'cancelled' && apt.appointment_status !== 'cancelled')) {
        map.set(apt.ticket_id, apt)
      }
    }
    return map
  }, [appointments])

  const paymentsByTicket = React.useMemo(() => {
    const map = new Map<string, PaymentDetailView[]>()
    for (const pay of payments) {
      if (!pay.ticket_id) continue
      const list = map.get(pay.ticket_id)
      if (list) list.push(pay)
      else map.set(pay.ticket_id, [pay])
    }
    return map
  }, [payments])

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
      service_address: '',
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

  const customerAppliances = React.useMemo(
    () =>
      appliances.filter(
        (a) => a.customer_id === selectedCustomerId && a.registration_status !== 'cancelled'
      ),
    [appliances, selectedCustomerId]
  )

  const selectedAppliance = React.useMemo(
    () => customerAppliances.find((a) => a.appliance_id === selectedApplianceId) ?? null,
    [customerAppliances, selectedApplianceId]
  )

  const customerOptions: ComboboxOption[] = React.useMemo(
    () =>
      customers.map((c) => ({
        value: c.user_id,
        label: formatFullName(c),
        sublabel: `${c.user_id} · ${c.phone || c.email} · ${c.branch_location || 'No branch'}`,
        keywords: `${c.email} ${c.phone ?? ''} ${c.address_city ?? ''} ${c.address_barangay ?? ''}`,
      })),
    [customers]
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
      service_address: '',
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
    setFeedback(null)
    setCreateOpen(true)
  }

  function handleCustomerSelect(customerId: string) {
    createForm.setValue('customer_id', customerId, { shouldValidate: true })
    const cust = customers.find((c) => c.user_id === customerId)
    const firstApp = appliances.find(
      (a) => a.customer_id === customerId && a.registration_status !== 'cancelled'
    )
    createForm.setValue('appliance_id', firstApp?.appliance_id ?? '', { shouldValidate: true })
    if (cust) {
      const addr = formatAddress({
        street: cust.address_street,
        barangay: cust.address_barangay,
        city: cust.address_city,
        province: cust.address_province,
        zip: cust.address_zip_code,
      })
      createForm.setValue('service_address', addr === '—' ? '' : addr, { shouldValidate: true })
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
    setFeedback(null)
    startTransition(async () => {
      const result = await adminCreateRepairAction(values)
      if (result.success) {
        setCreateOpen(false)
        setFeedback({ type: 'success', message: result.message })
      } else {
        setFeedback({ type: 'error', message: result.error })
      }
    })
  }

  function handleCancelTicket(ticket: RepairDetailView) {
    setFeedback(null)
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
      setFeedback(
        result.success
          ? { type: 'success', message: `Cancelled ticket ${ticket.ticket_id}.` }
          : { type: 'error', message: result.error }
      )
    })
  }

  function openDrawer(ticketId: string, tab: AdminDrawerTab) {
    setDrawerTab(tab)
    setDrawerTicketId(ticketId)
  }

  const workflowCounts = React.useMemo(() => {
    let unassigned = 0
    let scheduled = 0
    let inProgress = 0
    let awaitingPayment = 0
    let completed = 0
    for (const r of repairs) {
      if (!['completed', 'cancelled'].includes(r.status) && !r.technician_id) unassigned += 1
      if (r.status === 'assigned' || r.status === 'confirmed') scheduled += 1
      if (r.status === 'in_progress') inProgress += 1
      if (r.status === 'awaiting_payment') awaitingPayment += 1
      if (r.status === 'completed') completed += 1
    }
    return {
      all: repairs.length,
      unassigned,
      scheduled,
      in_progress: inProgress,
      awaiting_payment: awaitingPayment,
      completed,
    }
  }, [repairs])

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    return repairs
      .filter((r) => {
        if (workflowTab === 'unassigned') {
          if (['completed', 'cancelled'].includes(r.status) || Boolean(r.technician_id)) return false
        } else if (workflowTab === 'scheduled') {
          if (!['assigned', 'confirmed'].includes(r.status)) return false
        } else if (workflowTab === 'in_progress') {
          if (r.status !== 'in_progress') return false
        } else if (workflowTab === 'awaiting_payment') {
          if (r.status !== 'awaiting_payment') return false
        } else if (workflowTab === 'completed') {
          if (r.status !== 'completed') return false
        }

        if (statusFilter !== 'all' && r.status !== statusFilter) return false
        if (priorityFilter !== 'all' && r.priority !== priorityFilter) return false
        if (sourceFilter !== 'all' && (r.ticket_source ?? 'walk_in') !== sourceFilter) return false
        if (branchFilter !== 'all' && r.customer_branch !== branchFilter) return false

        const visitDate = appointmentByTicket.get(r.ticket_id)?.scheduled_date ?? r.scheduled_date
        if (dateMode === 'single' && singleDate && visitDate !== singleDate) return false
        if (dateMode === 'range') {
          if (dateFrom && visitDate < dateFrom) return false
          if (dateTo && visitDate > dateTo) return false
        }

        if (!q) return true
        const apt = appointmentByTicket.get(r.ticket_id)
        const address = apt?.service_address ?? r.service_address ?? ''
        return (
          r.ticket_id.toLowerCase().includes(q) ||
          (apt?.appointment_id ?? r.appointment_id ?? '').toLowerCase().includes(q) ||
          `${r.customer_first_name} ${r.customer_last_name}`.toLowerCase().includes(q) ||
          `${r.technician_first_name ?? ''} ${r.technician_last_name ?? ''}`.toLowerCase().includes(q) ||
          (r.appliance_name ?? '').toLowerCase().includes(q) ||
          r.appliance_brand.toLowerCase().includes(q) ||
          r.appliance_category.toLowerCase().includes(q) ||
          r.appliance_serial_number.toLowerCase().includes(q) ||
          address.toLowerCase().includes(q)
        )
      })
      .sort((a, b) => {
        const aClosed = ['completed', 'cancelled'].includes(a.status)
        const bClosed = ['completed', 'cancelled'].includes(b.status)
        if (aClosed !== bClosed) return aClosed ? 1 : -1

        const prioDiff = (PRIORITY_WEIGHT[b.priority] ?? 0) - (PRIORITY_WEIGHT[a.priority] ?? 0)
        if (!aClosed && prioDiff !== 0) return prioDiff

        const aDate = appointmentByTicket.get(a.ticket_id)?.scheduled_date ?? a.scheduled_date
        const bDate = appointmentByTicket.get(b.ticket_id)?.scheduled_date ?? b.scheduled_date
        if (aDate !== bDate) {
          return aClosed ? bDate.localeCompare(aDate) : aDate.localeCompare(bDate)
        }

        const aSlot = getSlotIndex(appointmentByTicket.get(a.ticket_id)?.time_slot ?? a.time_slot)
        const bSlot = getSlotIndex(appointmentByTicket.get(b.ticket_id)?.time_slot ?? b.time_slot)
        if (aSlot !== bSlot) return aSlot - bSlot

        return b.created_at.localeCompare(a.created_at)
      })
  }, [
    repairs,
    workflowTab,
    statusFilter,
    priorityFilter,
    sourceFilter,
    branchFilter,
    dateMode,
    singleDate,
    dateFrom,
    dateTo,
    search,
    appointmentByTicket,
  ])

  const activeDrawerTicket = repairs.find((r) => r.ticket_id === drawerTicketId) ?? null
  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (priorityFilter !== 'all' ? 1 : 0) +
    (sourceFilter !== 'all' ? 1 : 0) +
    (branchFilter !== 'all' ? 1 : 0) +
    (dateMode !== 'all' ? 1 : 0)
  const activeDrawerAppointment = activeDrawerTicket
    ? appointmentByTicket.get(activeDrawerTicket.ticket_id) ?? null
    : null
  const activeDrawerPayments = activeDrawerTicket
    ? paymentsByTicket.get(activeDrawerTicket.ticket_id) ?? []
    : []

  return (
    <Card>
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Repairs &amp; Dispatch Board</CardTitle>
          <CardDescription>
            Unified operations queue for walk-in, phone, and app tickets — filter by date, prioritize urgent jobs, dispatch technicians, and verify billing.
          </CardDescription>
        </div>
        <Button onClick={openCreate} disabled={customers.length === 0}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Create Ticket</span>
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {feedback && !createOpen && !activeDrawerTicket && (
          <FormBanner type={feedback.type} message={feedback.message} />
        )}

        {/* Quick Workflow View Tabs */}
        <div
          role="tablist"
          aria-label="Ticket workflow stages"
          className="flex flex-nowrap items-center gap-1 overflow-x-auto rounded-xl border border-border bg-muted/40 p-1.5 spindle-scroll"
        >
          {(
            [
              { id: 'all', label: `All (${workflowCounts.all})` },
              { id: 'unassigned', label: `Needs Dispatch (${workflowCounts.unassigned})` },
              { id: 'scheduled', label: `Scheduled (${workflowCounts.scheduled})` },
              { id: 'in_progress', label: `In Progress (${workflowCounts.in_progress})` },
              { id: 'awaiting_payment', label: `Awaiting Pay (${workflowCounts.awaiting_payment})` },
              { id: 'completed', label: `Completed (${workflowCounts.completed})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={workflowTab === tab.id}
              onClick={() => setWorkflowTab(tab.id)}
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
        <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-3">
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
                  placeholder="Search ticket, appointment, customer, tech, serial..."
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
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-full lg:w-36 bg-card" aria-label="Filter by status">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  {REPAIR_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {humanizeLabel(s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                <SelectTrigger className="w-full lg:w-32 bg-card" aria-label="Filter by priority">
                  <SelectValue placeholder="All Priorities" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Priorities</SelectItem>
                  {REPAIR_PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {PRIORITY_DEFINITIONS[p].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={sourceFilter} onValueChange={setSourceFilter}>
                <SelectTrigger className="w-full lg:w-32 bg-card" aria-label="Filter by intake source">
                  <SelectValue placeholder="All Sources" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Channels</SelectItem>
                  {TICKET_SOURCES.map((src) => (
                    <SelectItem key={src} value={src}>
                      {TICKET_SOURCE_LABELS[src]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={branchFilter} onValueChange={setBranchFilter}>
                <SelectTrigger className="w-full lg:w-44 bg-card" aria-label="Filter by branch">
                  <SelectValue placeholder="All Branches" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Branches</SelectItem>
                  {SERVICE_BRANCHES.map((b) => (
                    <SelectItem key={b} value={b}>
                      {b}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Date / Date Range Filter Row */}
          <div className={cn('flex flex-wrap items-center gap-2 border-t border-border/70 pt-2.5 text-xs', !mobileFiltersOpen && 'hidden lg:flex')}>
            <span className="inline-flex items-center gap-1.5 font-semibold text-muted-foreground mr-1">
              <CalendarDays className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>Visit Date:</span>
            </span>

            <div className="inline-flex rounded-lg border border-border bg-card p-0.5">
              {(
                [
                  { id: 'all', label: 'All Dates' },
                  { id: 'single', label: 'Single Date' },
                  { id: 'range', label: 'Date Range' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDateMode(m.id)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    dateMode === m.id
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {dateMode === 'single' && (
              <Input
                type="date"
                value={singleDate}
                onChange={(e) => setSingleDate(e.target.value)}
                aria-label="Filter single visit date"
                className="h-8 w-40 bg-card text-xs"
              />
            )}

            {dateMode === 'range' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  aria-label="Filter start date"
                  className="h-8 w-36 bg-card text-xs"
                />
                <span className="text-muted-foreground">to</span>
                <Input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label="Filter end date"
                  className="h-8 w-36 bg-card text-xs"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1 ml-auto">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => {
                  setDateMode('single')
                  setSingleDate(todayISO)
                }}
              >
                Today
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => {
                  setDateMode('range')
                  setDateFrom(todayISO)
                  setDateTo(addDaysISO(todayISO, 7))
                }}
              >
                Next 7 Days
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                onClick={() => {
                  setDateMode('range')
                  setDateFrom(`${todayISO.slice(0, 7)}-01`)
                  setDateTo(addDaysISO(todayISO, 30))
                }}
              >
                This Month
              </Button>
              {dateMode !== 'all' && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px] text-muted-foreground"
                  onClick={() => setDateMode('all')}
                >
                  Clear Date
                </Button>
              )}
            </div>
          </div>
        </div>

        {repairs.length === 0 ? (
          <EmptyState
            icon={Wrench}
            title="No repair tickets yet"
            description="Create a ticket or wait for customer app bookings to populate the unified dispatch board."
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No matching tickets"
            description="Try adjusting your date range, workflow tab, or search keywords."
          />
        ) : (
          <>
            <ScrollableList regionLabel="Unified repair and dispatch list" className="md:hidden p-0.5 pr-1">
              <div className="space-y-3">
                {filtered.map((t) => {
                  const apt = appointmentByTicket.get(t.ticket_id)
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
                            {getApplianceDisplayName(t)} &middot; {t.customer_branch || '—'}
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
                          onClick={() => openDrawer(t.ticket_id, t.technician_id ? 'repair' : 'dispatch')}
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t.technician_id ? 'Manage' : 'Dispatch'}</span>
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </ScrollableList>

            <div className="hidden md:block">
              <Table regionLabel="Unified repairs and dispatch table">
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-2.5">Ticket &amp; Schedule</TableHead>
                    <TableHead className="px-2.5">Customer</TableHead>
                    <TableHead className="px-2.5">Appliance</TableHead>
                    <TableHead className="px-2.5">Dispatch</TableHead>
                    <TableHead className="px-2.5">Status &amp; Priority</TableHead>
                    <TableHead className="px-2.5">Billing</TableHead>
                    <TableHead className="px-2.5 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((t) => {
                    const apt = appointmentByTicket.get(t.ticket_id)
                    const visitDate = apt?.scheduled_date ?? t.scheduled_date
                    const timeSlot = apt?.time_slot ?? t.time_slot
                    const aptStatus = apt?.appointment_status ?? t.appointment_status
                    const address = apt?.service_address ?? t.service_address ?? t.customer_branch
                    return (
                      <TableRow key={t.ticket_id}>
                        <TableCell className="px-2.5 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="font-mono text-xs font-semibold text-primary whitespace-nowrap">
                              {t.ticket_id}
                            </span>
                            <TicketSourceBadge source={t.ticket_source} />
                          </div>
                          <p className="mt-1 text-xs font-medium text-foreground whitespace-nowrap">
                            {formatManilaDate(visitDate)}
                          </p>
                          {timeSlot && <p className="text-[11px] text-primary whitespace-nowrap">{timeSlot}</p>}
                        </TableCell>
                        <TableCell className="px-2.5 py-3 max-w-[140px]">
                          <p className="font-semibold text-foreground truncate">
                            {t.customer_first_name} {t.customer_last_name}
                          </p>
                          <p className="text-xs text-muted-foreground truncate">
                            {address || '—'}
                          </p>
                        </TableCell>
                        <TableCell className="px-2.5 py-3 max-w-[155px]">
                          <p className="font-medium text-foreground truncate" title={getApplianceDisplayName(t)}>
                            {getApplianceDisplayName(t)}
                          </p>
                          <p className="font-mono text-xs text-muted-foreground truncate">
                            {t.appliance_brand} {t.appliance_model_number}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground truncate">
                            {t.appliance_serial_number}
                          </p>
                        </TableCell>
                        <TableCell className="px-2.5 py-3 max-w-[130px]">
                          {t.technician_first_name ? (
                            <div className="space-y-1">
                              <p className="font-medium text-foreground truncate">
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
                              onClick={() => openDrawer(t.ticket_id, 'dispatch')}
                              className="h-7 px-2 text-xs border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                            >
                              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Assign</span>
                            </Button>
                          )}
                        </TableCell>
                        <TableCell className="px-2.5 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <StatusBadge status={t.status} />
                            <StatusBadge status={t.priority} showIcon={false} />
                          </div>
                        </TableCell>
                        <TableCell className="px-2.5 py-3 tabular-nums text-xs whitespace-nowrap">
                          <p>Est: {formatPHP(t.estimated_cost_php)}</p>
                          <p className="font-semibold">
                            Final: {t.final_cost_php !== null ? formatPHP(t.final_cost_php) : '—'}
                          </p>
                          <p className="text-emerald-700">Paid: {formatPHP(t.verified_paid_php)}</p>
                        </TableCell>
                        <TableCell className="px-2.5 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openDrawer(t.ticket_id, 'dispatch')}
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

          {feedback && createOpen && <FormBanner type={feedback.type} message={feedback.message} />}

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
                      onValueChange={handleCustomerSelect}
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
                      disabled={!selectedCustomerId}
                      placeholder={
                        selectedCustomerId
                          ? customerAppliances.length > 0
                            ? 'Search & select appliance...'
                            : 'No registered appliances'
                          : 'Select a customer first'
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

            <div className="space-y-1.5">
              <Label htmlFor="adm-r-addr">
                Service Address <span className="text-destructive">*</span>
              </Label>
              <Textarea id="adm-r-addr" rows={2} {...createForm.register('service_address')} />
              {createForm.formState.errors.service_address && (
                <p role="alert" className="text-xs text-destructive">
                  {createForm.formState.errors.service_address.message}
                </p>
              )}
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
        ticket={activeDrawerTicket}
        appointment={activeDrawerAppointment}
        payments={activeDrawerPayments}
        technicians={technicians}
        allAppointments={appointments}
        open={Boolean(activeDrawerTicket)}
        initialTab={drawerTab}
        onOpenChange={(open) => {
          if (!open) setDrawerTicketId(null)
        }}
      />
    </Card>
  )
}
