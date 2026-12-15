'use client'

import * as React from 'react'
import dynamic from 'next/dynamic'
import { useForm, Controller, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { BarChart3, Loader2, Pencil, Search, Sparkles, UserCheck, Wrench } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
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
import { MultiSelectFilter } from '@/components/shared/multi-select-filter'
import { PaginationControls } from '@/components/shared/pagination-controls'
import { SearchableCombobox, type ComboboxOption } from '@/components/shared/searchable-combobox'
import { StatusBadge } from '@/components/shared/status-badge'
import { UserAvatar } from '@/components/shared/user-avatar'
import {
  APPLIANCE_CATEGORIES,
  SERVICE_BRANCHES,
  TIME_SLOTS,
  getApplianceDisplayName,
} from '@/lib/constants'
import { formatFullName, formatPHPhone, getManilaTodayISO } from '@/lib/formatters'
import { cn } from '@/lib/utils'
import type {
  AppointmentDetailView,
  PaymentDetailView,
  RepairDetailView,
  UserWithRole,
} from '@/types/database'
import {
  adminAssignTechnicianAction,
  adminToggleUserActiveAction,
  adminUpdateTechProfileAction,
} from '../actions/admin-actions'
import {
  getTechnicianProductivityAction,
  lookupActiveTechniciansAction,
  lookupAssignableRepairsAction,
  searchAdminTechniciansAction,
  type TechnicianRosterStats,
} from '../actions/admin-query-actions'
import {
  adminAssignTechSchema,
  adminTechProfileSchema,
  type AdminAssignTechInput,
  type AdminTechProfileInput,
} from '../schemas/admin-schemas'

const PAGE_SIZE = 10

const TechnicianProductivitySheet = dynamic(
  () =>
    import('./technician-productivity-sheet').then(
      (m) => m.TechnicianProductivitySheet
    ),
  { ssr: false }
)

export function TechniciansPanel() {
  const [search, setSearch] = React.useState('')
  const [specializationFilters, setSpecializationFilters] = React.useState<string[]>([])
  const [rows, setRows] = React.useState<UserWithRole[]>([])
  const [statsByTechId, setStatsByTechId] = React.useState<Record<string, TechnicianRosterStats>>({})
  const [totalCount, setTotalCount] = React.useState(0)
  const [page, setPage] = React.useState(1)
  const [hasSearched, setHasSearched] = React.useState(false)
  const [isFetching, setIsFetching] = React.useState(false)

  const [selectedTechForTracker, setSelectedTechForTracker] = React.useState<UserWithRole | null>(
    null
  )
  const [productivityData, setProductivityData] = React.useState<{
    repairs: RepairDetailView[]
    appointments: AppointmentDetailView[]
    payments: PaymentDetailView[]
  }>({ repairs: [], appointments: [], payments: [] })
  const [isLoadingProductivity, setIsLoadingProductivity] = React.useState(false)

  const [ticketOptions, setTicketOptions] = React.useState<ComboboxOption[]>([])
  const [isSearchingTickets, setIsSearchingTickets] = React.useState(false)
  const [techOptions, setTechOptions] = React.useState<ComboboxOption[]>([])
  const [isSearchingTechs, setIsSearchingTechs] = React.useState(false)
  const [selectedTechFallback, setSelectedTechFallback] = React.useState<ComboboxOption | null>(null)

  const [editingTech, setEditingTech] = React.useState<UserWithRole | null>(null)
  const [assignOpen, setAssignOpen] = React.useState(false)
  const [isPending, startTransition] = React.useTransition()

  const todayISO = getManilaTodayISO()

  async function runSearch(nextPage = 1) {
    setIsFetching(true)
    try {
      const res = await searchAdminTechniciansAction({
        query: search,
        specializations: specializationFilters,
        page: nextPage,
        pageSize: PAGE_SIZE,
      })
      setRows(res.rows)
      setStatsByTechId(res.statsByTechId)
      setTotalCount(res.totalCount)
      setPage(res.page)
      setHasSearched(true)
    } catch {
      toast.error('Failed to search technicians.')
    } finally {
      setIsFetching(false)
    }
  }

  async function openProductivitySheet(tech: UserWithRole) {
    setSelectedTechForTracker(tech)
    setProductivityData({ repairs: [], appointments: [], payments: [] })
    setIsLoadingProductivity(true)
    try {
      const data = await getTechnicianProductivityAction(tech.user_id)
      setProductivityData(data)
    } catch {
      toast.error('Failed to load technician productivity.')
    } finally {
      setIsLoadingProductivity(false)
    }
  }

  const handleTicketSearch = React.useCallback(async (query: string) => {
    setIsSearchingTickets(true)
    try {
      const list = await lookupAssignableRepairsAction(query)
      setTicketOptions(
        list.map((r) => ({
          value: r.ticket_id,
          label: `${r.ticket_id} — ${r.customer_first_name} ${r.customer_last_name}`,
          sublabel: `${getApplianceDisplayName(r)} · ${r.scheduled_date}`,
        }))
      )
    } catch {
      setTicketOptions([])
    } finally {
      setIsSearchingTickets(false)
    }
  }, [])

  const handleTechSearch = React.useCallback(async (query: string) => {
    setIsSearchingTechs(true)
    try {
      const list = await lookupActiveTechniciansAction(query)
      setTechOptions(
        list.map((t) => ({
          value: t.user_id,
          label: `${formatFullName(t)}${t.nickname ? ` (${t.nickname})` : ''}`,
          sublabel: `${t.user_id} · ${t.branch_location || 'Unassigned'}`,
        }))
      )
    } catch {
      setTechOptions([])
    } finally {
      setIsSearchingTechs(false)
    }
  }, [])

  const editForm = useForm<AdminTechProfileInput>({
    resolver: zodResolver(adminTechProfileSchema),
    mode: 'onBlur',
    defaultValues: {
      technician_id: '',
      branch_location: SERVICE_BRANCHES[0],
      specializations: [],
      certification_no: '',
    },
  })

  const assignForm = useForm<AdminAssignTechInput>({
    resolver: zodResolver(adminAssignTechSchema),
    mode: 'onBlur',
    defaultValues: {
      ticket_id: '',
      technician_id: '',
      scheduled_date: todayISO,
      time_slot: TIME_SLOTS[0],
    },
  })

  function openEditTech(user: UserWithRole) {
    setEditingTech(user)
    editForm.reset({
      technician_id: user.user_id,
      branch_location: (user.branch_location as AdminTechProfileInput['branch_location']) ?? SERVICE_BRANCHES[0],
      specializations: user.specializations ?? [],
      certification_no: user.certification_no ?? '',
    })
  }

  function openAssignModal(defaultTech?: UserWithRole) {
    setSelectedTechFallback(
      defaultTech
        ? {
            value: defaultTech.user_id,
            label: formatFullName(defaultTech),
            sublabel: `${defaultTech.user_id} · ${defaultTech.branch_location || 'Unassigned'}`,
          }
        : null
    )
    assignForm.reset({
      ticket_id: '',
      technician_id: defaultTech?.user_id ?? '',
      scheduled_date: todayISO,
      time_slot: TIME_SLOTS[0],
    })
    setAssignOpen(true)
  }

  function onEditSubmit(values: AdminTechProfileInput) {
    startTransition(async () => {
      const result = await adminUpdateTechProfileAction(values)
      if (result.success) {
        setEditingTech(null)
        toast.success(result.message)
        if (hasSearched) await runSearch(page)
      } else {
        toast.error(result.error)
      }
    })
  }

  function onAssignSubmit(values: AdminAssignTechInput) {
    startTransition(async () => {
      const result = await adminAssignTechnicianAction(values)
      if (result.success) {
        setAssignOpen(false)
        toast.success(result.message)
        if (hasSearched) await runSearch(page)
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleDeactivateTech(userId: string, nextActive: boolean) {
    startTransition(async () => {
      const result = await adminToggleUserActiveAction(userId, nextActive)
      if (result.success) {
        toast.success(result.message)
        if (hasSearched) await runSearch(page)
      } else {
        toast.error(result.error)
      }
    })
  }

  const selectedSpecs = useWatch({ control: editForm.control, name: 'specializations' }) ?? []
  const proposedSpecsForEdit = editingTech?.proposed_specializations ?? []

  return (
    <Card>
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Technician Roster &amp; Dispatch Allocation</CardTitle>
          <CardDescription>
            Click any technician to open their productivity tracker, manage branch &amp; specializations, or dispatch tickets.
          </CardDescription>
        </div>
        <Button onClick={() => openAssignModal()}>
          <UserCheck className="h-4 w-4" aria-hidden="true" />
          <span>Assign Technician to Ticket</span>
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void runSearch(1)
          }}
          className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
        >
          <div className="relative flex-1 max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search technician, nickname, ID, branch, cert..."
              aria-label="Search technicians"
              className="pl-9"
            />
          </div>

          <MultiSelectFilter
            label="Specializations"
            allLabel="All Specializations"
            options={APPLIANCE_CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
            selected={specializationFilters}
            onChange={setSpecializationFilters}
            className="w-full sm:w-60"
            ariaLabel="Filter by specializations"
          />

          <Button type="submit" disabled={isFetching} className="w-full sm:w-auto shrink-0">
            {isFetching ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Search</span>
          </Button>
        </form>

        {!hasSearched ? (
          <EmptyState
            icon={Wrench}
            title="Search the technician roster"
            description="Enter a technician name, branch, or certification — or select specialization filters — then click Search."
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No matching technicians"
            description="Try a different search keyword or specialization filter."
          />
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {rows.map((tech) => {
                const activeJobs = statsByTechId[tech.user_id]?.activeCount ?? 0
                const fullName = formatFullName(tech)
                const specs = tech.specializations ?? []
                const proposedCount = tech.proposed_specializations?.length ?? 0

                return (
                  <div
                    key={tech.user_id}
                    role="button"
                    tabIndex={0}
                    onClick={() => void openProductivitySheet(tech)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        void openProductivitySheet(tech)
                      }
                    }}
                    className="rounded-xl border border-border bg-card p-4 space-y-3 cursor-pointer transition-colors hover:border-primary/50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <UserAvatar
                          avatarUrl={tech.avatar_url}
                          avatarPosition={tech.avatar_position}
                          name={fullName}
                          size="md"
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground truncate">{fullName}</p>
                          {tech.nickname && (
                            <p className="text-xs text-primary font-medium">aka {tech.nickname}</p>
                          )}
                          <p className="font-mono text-xs text-muted-foreground truncate">
                            {tech.branch_location || 'Unassigned'} &middot; {formatPHPhone(tech.phone)}
                          </p>
                        </div>
                      </div>
                      <StatusBadge status={tech.is_active ? 'active' : 'inactive'} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span>
                        Active queue: <span className="font-semibold text-foreground">{activeJobs}</span>
                      </span>
                      {specs.slice(0, 2).map((spec) => (
                        <Badge key={spec} variant="outline" className="text-[10px]">
                          {spec}
                        </Badge>
                      ))}
                      {specs.length > 2 && (
                        <Badge variant="slate" className="text-[10px]">
                          +{specs.length - 2}
                        </Badge>
                      )}
                      {proposedCount > 0 && (
                        <Badge variant="amber" className="text-[10px]">
                          {proposedCount} proposed
                        </Badge>
                      )}
                    </div>
                    <div
                      className="flex flex-wrap gap-1.5 border-t border-border pt-2.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void openProductivitySheet(tech)}
                      >
                        <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Tracker</span>
                      </Button>
                      {tech.is_active && (
                        <Button type="button" size="sm" variant="outline" onClick={() => openAssignModal(tech)}>
                          Dispatch
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="outline" onClick={() => openEditTech(tech)}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="hidden md:block">
              <Table regionLabel="Technician roster and workload" className="table-fixed w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[24%]">Technician</TableHead>
                    <TableHead className="w-[18%]">Branch &amp; Cert</TableHead>
                    <TableHead className="w-[24%]">Specializations</TableHead>
                    <TableHead className="w-[10%]">Active Load</TableHead>
                    <TableHead className="w-[9%]">Status</TableHead>
                    <TableHead className="w-[15%] text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((tech) => {
                    const activeJobs = statsByTechId[tech.user_id]?.activeCount ?? 0
                    const fullName = formatFullName(tech)
                    const specs = tech.specializations ?? []
                    const proposedCount = tech.proposed_specializations?.length ?? 0

                    return (
                      <TableRow
                        key={tech.user_id}
                        onClick={() => void openProductivitySheet(tech)}
                        className="cursor-pointer transition-colors hover:bg-muted/40"
                      >
                        <TableCell className="min-w-0">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar
                              avatarUrl={tech.avatar_url}
                              avatarPosition={tech.avatar_position}
                              name={fullName}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-foreground truncate" title={fullName}>
                                {fullName}
                              </p>
                              <p className="font-mono text-xs text-muted-foreground truncate">
                                {tech.user_id} &middot; {formatPHPhone(tech.phone)}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="min-w-0">
                          <p className="text-xs font-medium truncate" title={tech.branch_location || 'Unassigned'}>
                            {tech.branch_location || 'Unassigned'}
                          </p>
                          <p className="font-mono text-xs text-muted-foreground truncate" title={tech.certification_no || 'No cert on file'}>
                            {tech.certification_no || 'No cert on file'}
                          </p>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {specs.length > 0 ? (
                              specs.slice(0, 2).map((spec) => (
                                <Badge key={spec} variant="outline" className="text-[11px]">
                                  {spec}
                                </Badge>
                              ))
                            ) : (
                              <span className="text-xs text-muted-foreground">None assigned</span>
                            )}
                            {specs.length > 2 && (
                              <Badge variant="slate" className="text-[11px]">
                                +{specs.length - 2}
                              </Badge>
                            )}
                            {proposedCount > 0 && (
                              <Badge variant="amber" className="text-[10px]">
                                {proposedCount} proposed
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="tabular-nums">
                          <span className="font-semibold text-foreground">{activeJobs}</span>
                          <span className="text-xs text-muted-foreground"> active</span>
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={tech.is_active ? 'active' : 'inactive'} />
                        </TableCell>
                        <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => void openProductivitySheet(tech)}
                              aria-label={`View productivity for ${tech.user_id}`}
                            >
                              <BarChart3 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                            </Button>
                            {tech.is_active && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openAssignModal(tech)}
                              >
                                Dispatch
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => openEditTech(tech)}
                              aria-label={`Edit technician ${tech.user_id}`}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                            <ConfirmationDialog
                              trigger={
                                <Button type="button" size="sm" variant="ghost">
                                  <span className="text-xs text-muted-foreground">
                                    {tech.is_active ? 'Deactivate' : 'Activate'}
                                  </span>
                                </Button>
                              }
                              title={`${tech.is_active ? 'Deactivate' : 'Activate'} technician ${formatFullName(tech)}?`}
                              description={
                                tech.is_active
                                  ? 'Deactivated technicians cannot sign in or receive new dispatch assignments.'
                                  : 'Restores field technician portal access.'
                              }
                              confirmLabel={tech.is_active ? 'Deactivate' : 'Activate'}
                              destructive={tech.is_active}
                              isPending={isPending}
                              onConfirm={() => handleDeactivateTech(tech.user_id, !tech.is_active)}
                            />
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
              itemLabel="technicians"
            />
          </>
        )}
      </CardContent>

      <TechnicianProductivitySheet
        technician={selectedTechForTracker}
        repairs={productivityData.repairs}
        appointments={productivityData.appointments}
        payments={productivityData.payments}
        isLoading={isLoadingProductivity}
        open={Boolean(selectedTechForTracker)}
        onOpenChange={(open) => {
          if (!open) setSelectedTechForTracker(null)
        }}
        onEditCredentials={(tech) => openEditTech(tech)}
        onDispatchTicket={(techId) => {
          const found = rows.find((r) => r.user_id === techId)
          openAssignModal(found)
        }}
        canDispatch={true}
      />

      {/* Edit Technician Credentials Modal */}
      <Dialog
        open={Boolean(editingTech)}
        onOpenChange={(open) => {
          if (!open) setEditingTech(null)
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Technician Credentials ({editingTech ? formatFullName(editingTech) : ''})
            </DialogTitle>
            <DialogDescription>
              Assign branch, appliance specializations, and TESDA certification credentials.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={editForm.handleSubmit(onEditSubmit)} className="space-y-4" noValidate>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="tp-branch">Branch Location</Label>
                <Controller
                  name="branch_location"
                  control={editForm.control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="tp-branch">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SERVICE_BRANCHES.map((b) => (
                          <SelectItem key={b} value={b}>
                            {b}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tp-cert">TESDA Certification No.</Label>
                <Input id="tp-cert" {...editForm.register('certification_no')} />
                {editForm.formState.errors.certification_no && (
                  <p role="alert" className="text-xs text-destructive">
                    {editForm.formState.errors.certification_no.message}
                  </p>
                )}
              </div>
            </div>

            {proposedSpecsForEdit.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-amber-ink">
                    Proposed by Technician for Review:
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const merged = Array.from(
                        new Set([...selectedSpecs, ...proposedSpecsForEdit])
                      )
                      editForm.setValue('specializations', merged, { shouldValidate: true })
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-amber-ink" aria-hidden="true" />
                    <span>Apply Proposed</span>
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {proposedSpecsForEdit.map((spec) => (
                    <Badge key={spec} variant="amber" className="text-[11px]">
                      {spec}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label>Assigned Appliance Specializations</Label>
              <div className="grid gap-2 sm:grid-cols-2">
                {APPLIANCE_CATEGORIES.map((cat) => {
                  const checked = selectedSpecs.includes(cat)
                  const id = `adm-spec-${cat.toLowerCase().replace(/[^a-z0-9]/g, '-')}`
                  return (
                    <label
                      key={cat}
                      htmlFor={id}
                      className={cn(
                        'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium cursor-pointer',
                        checked ? 'border-primary bg-primary-tint/70' : 'border-border'
                      )}
                    >
                      <Checkbox
                        id={id}
                        checked={checked}
                        onCheckedChange={(v) => {
                          const next = v === true
                            ? [...selectedSpecs, cat]
                            : selectedSpecs.filter((s) => s !== cat)
                          editForm.setValue('specializations', next, { shouldValidate: true })
                        }}
                      />
                      <span>{cat}</span>
                    </label>
                  )
                })}
              </div>
              {editForm.formState.errors.specializations && (
                <p role="alert" className="text-xs text-destructive">
                  {editForm.formState.errors.specializations.message}
                </p>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingTech(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>Save Credentials</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Assign Technician Modal (Row-Locked RPC) */}
      <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Dispatch &amp; Assign Technician</DialogTitle>
            <DialogDescription>
              Locks the repair ticket and daily time slot to prevent double-booking conflicts.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={assignForm.handleSubmit(onAssignSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="assign-ticket">Repair Ticket</Label>
              <Controller
                name="ticket_id"
                control={assignForm.control}
                render={({ field }) => (
                  <SearchableCombobox
                    id="assign-ticket"
                    options={ticketOptions}
                    value={field.value}
                    onValueChange={field.onChange}
                    onSearchChange={handleTicketSearch}
                    isLoading={isSearchingTickets}
                    placeholder="Search repair ticket..."
                    searchPlaceholder="Type ticket ID, customer, or appliance..."
                    emptyMessage="No active tickets match."
                    ariaLabel="Repair Ticket"
                  />
                )}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="assign-tech">Technician</Label>
              <Controller
                name="technician_id"
                control={assignForm.control}
                render={({ field }) => (
                  <SearchableCombobox
                    id="assign-tech"
                    options={techOptions}
                    value={field.value}
                    onValueChange={field.onChange}
                    onSearchChange={handleTechSearch}
                    isLoading={isSearchingTechs}
                    selectedOptionFallback={selectedTechFallback}
                    placeholder="Search active technician..."
                    searchPlaceholder="Type technician name, ID, or branch..."
                    emptyMessage="No active technicians match."
                    ariaLabel="Technician"
                  />
                )}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="assign-date">Scheduled Date</Label>
                <Input id="assign-date" type="date" {...assignForm.register('scheduled_date')} />
                {assignForm.formState.errors.scheduled_date && (
                  <p role="alert" className="text-xs text-destructive">
                    {assignForm.formState.errors.scheduled_date.message}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="assign-slot">Time Slot (PHT)</Label>
                <Controller
                  name="time_slot"
                  control={assignForm.control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="assign-slot">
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
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAssignOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>Confirm &amp; Lock Assignment</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
