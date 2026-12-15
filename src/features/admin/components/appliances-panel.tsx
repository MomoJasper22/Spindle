'use client'

import * as React from 'react'
import { useForm, Controller, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Laptop, Loader2, Pencil, Plus, Search, ShieldCheck, Trash2, XCircle } from 'lucide-react'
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
import { ApplianceIcon, ApplianceTypePicker } from '@/components/shared/appliance-icons'
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog'
import { toast } from '@/lib/toast'
import { EmptyState } from '@/components/shared/empty-state'
import { MultiSelectFilter } from '@/components/shared/multi-select-filter'
import { PaginationControls } from '@/components/shared/pagination-controls'
import { SearchableCombobox, type ComboboxOption } from '@/components/shared/searchable-combobox'
import { StatusBadge } from '@/components/shared/status-badge'
import {
  APPLIANCE_BRAND_SUGGESTIONS,
  APPLIANCE_CATEGORIES,
  REGISTRATION_STATUSES,
  getApplianceDisplayName,
  getDefaultApplianceIcon,
} from '@/lib/constants'
import { formatManilaDate, humanizeLabel } from '@/lib/formatters'
import type { CustomerApplianceRow } from '@/types/database'
import {
  adminDeleteApplianceAction,
  adminSetApplianceStatusAction,
  adminUpsertApplianceAction,
} from '../actions/admin-actions'
import {
  lookupCustomersAction,
  searchAdminAppliancesAction,
  type ApplianceOwnerSummary,
} from '../actions/admin-query-actions'
import { adminApplianceSchema, type AdminApplianceInput } from '../schemas/admin-schemas'

interface AppliancesPanelProps {
  initialStatus?: string
}

const PAGE_SIZE = 10

export function AdminAppliancesPanel({ initialStatus }: AppliancesPanelProps) {
  const [search, setSearch] = React.useState('')
  const [categoryFilters, setCategoryFilters] = React.useState<string[]>([])
  const [statusFilters, setStatusFilters] = React.useState<string[]>(
    initialStatus ? [initialStatus] : []
  )
  const [rows, setRows] = React.useState<CustomerApplianceRow[]>([])
  const [ownersById, setOwnersById] = React.useState<Record<string, ApplianceOwnerSummary>>({})
  const [totalCount, setTotalCount] = React.useState(0)
  const [page, setPage] = React.useState(1)
  const [hasSearched, setHasSearched] = React.useState(false)
  const [isFetching, setIsFetching] = React.useState(false)

  const [customerOptions, setCustomerOptions] = React.useState<ComboboxOption[]>([])
  const [isSearchingCustomers, setIsSearchingCustomers] = React.useState(false)
  const [selectedCustomerFallback, setSelectedCustomerFallback] =
    React.useState<ComboboxOption | null>(null)

  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<CustomerApplianceRow | null>(null)
  const [isPending, startTransition] = React.useTransition()

  const runSearch = React.useCallback(
    async (
      nextPage = 1,
      overrides?: { query?: string; categories?: string[]; statuses?: string[] }
    ) => {
      setIsFetching(true)
      try {
        const res = await searchAdminAppliancesAction({
          query: overrides?.query ?? search,
          categories: overrides?.categories ?? categoryFilters,
          statuses: overrides?.statuses ?? statusFilters,
          page: nextPage,
          pageSize: PAGE_SIZE,
        })
        setRows(res.rows)
        setOwnersById(res.ownersById)
        setTotalCount(res.totalCount)
        setPage(res.page)
        setHasSearched(true)
      } catch {
        toast.error('Failed to search appliances.')
      } finally {
        setIsFetching(false)
      }
    },
    [search, categoryFilters, statusFilters]
  )

  React.useEffect(() => {
    if (!initialStatus) return
    let cancelled = false
    async function loadInitial() {
      setIsFetching(true)
      try {
        const res = await searchAdminAppliancesAction({
          statuses: [initialStatus!],
          page: 1,
          pageSize: PAGE_SIZE,
        })
        if (!cancelled) {
          setRows(res.rows)
          setOwnersById(res.ownersById)
          setTotalCount(res.totalCount)
          setPage(res.page)
          setHasSearched(true)
        }
      } catch {
        if (!cancelled) toast.error('Failed to load appliances.')
      } finally {
        if (!cancelled) setIsFetching(false)
      }
    }
    void loadInitial()
    return () => {
      cancelled = true
    }
  }, [initialStatus])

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

  const form = useForm<AdminApplianceInput>({
    resolver: zodResolver(adminApplianceSchema),
    mode: 'onBlur',
    defaultValues: {
      customer_id: '',
      appliance_name: '',
      brand: '',
      category: '' as AdminApplianceInput['category'],
      model_number: '',
      serial_number: '',
      purchase_date: '',
      purchase_date_unknown: false,
      registration_status: 'verified',
      notes: '',
    },
  })

  const purchaseDateUnknown = Boolean(
    useWatch({ control: form.control, name: 'purchase_date_unknown' })
  )

  function openCreate() {
    setEditing(null)
    setSelectedCustomerFallback(null)
    form.reset({
      customer_id: '',
      appliance_name: '',
      brand: '',
      category: '' as AdminApplianceInput['category'],
      model_number: '',
      serial_number: '',
      purchase_date: '',
      purchase_date_unknown: false,
      registration_status: 'verified',
      notes: '',
    })
    setDialogOpen(true)
  }

  function openEdit(item: CustomerApplianceRow) {
    setEditing(item)
    const owner = ownersById[item.customer_id]
    setSelectedCustomerFallback(
      owner
        ? {
            value: owner.user_id,
            label: `${owner.first_name} ${owner.last_name}`.trim(),
            sublabel: `${owner.user_id} · ${owner.email}`,
          }
        : { value: item.customer_id, label: item.customer_id }
    )
    form.reset({
      customer_id: item.customer_id,
      appliance_name: item.appliance_name ?? '',
      brand: item.brand,
      category: item.category as AdminApplianceInput['category'],
      model_number: item.model_number,
      serial_number: item.serial_number,
      purchase_date: item.purchase_date ?? '',
      purchase_date_unknown: Boolean(item.purchase_date_unknown),
      registration_status: item.registration_status,
      notes: item.notes ?? '',
    })
    setDialogOpen(true)
  }

  function onSubmit(values: AdminApplianceInput) {
    const isUnknownDate = Boolean(values.purchase_date_unknown)
    const payload: AdminApplianceInput = {
      ...values,
      purchase_date: isUnknownDate ? '' : values.purchase_date,
      purchase_date_unknown: isUnknownDate,
      icon: getDefaultApplianceIcon(values.category),
    }
    startTransition(async () => {
      const result = await adminUpsertApplianceAction(payload, editing?.appliance_id)
      if (result.success) {
        setDialogOpen(false)
        toast.success(result.message)
        await runSearch(editing ? page : 1)
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleStatusChange(applianceId: string, status: 'verified' | 'cancelled') {
    startTransition(async () => {
      const result = await adminSetApplianceStatusAction(applianceId, status)
      if (result.success) {
        toast.success(result.message)
        if (hasSearched) await runSearch(page)
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleDelete(applianceId: string) {
    startTransition(async () => {
      const result = await adminDeleteApplianceAction(applianceId)
      if (result.success) {
        toast.success(result.message)
        if (hasSearched) {
          const nextPage = rows.length === 1 && page > 1 ? page - 1 : page
          await runSearch(nextPage)
        }
      } else {
        toast.error(result.error)
      }
    })
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Appliance Registrations &amp; Master Data</CardTitle>
          <CardDescription>
            Inspect customer appliance registrations across branches, verify serial numbers, or update master records.
          </CardDescription>
        </div>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Appliance Record</span>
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
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, serial, model, brand, customer..."
              aria-label="Search appliances"
              className="pl-9"
            />
          </div>

          <MultiSelectFilter
            label="Appliance Types"
            allLabel="All Appliance Types"
            options={APPLIANCE_CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
            selected={categoryFilters}
            onChange={setCategoryFilters}
            className="w-full sm:w-52"
            ariaLabel="Filter by appliance types"
          />

          <MultiSelectFilter
            label="Status"
            allLabel="All Statuses"
            options={REGISTRATION_STATUSES.map((st) => ({ value: st, label: humanizeLabel(st) }))}
            selected={statusFilters}
            onChange={setStatusFilters}
            className="w-full sm:w-48"
            ariaLabel="Filter by registration status"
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
            icon={Laptop}
            title="Search the appliances registry"
            description="Enter a serial number, brand, customer name — or leave search blank and pick filters — then click Search to load appliances."
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No matching appliances"
            description="Try a different serial number, brand, or status filter."
          />
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {rows.map((item) => {
                const owner = ownersById[item.customer_id]
                const ownerLabel = owner ? `${owner.first_name} ${owner.last_name}`.trim() : item.customer_id
                return (
                  <div key={item.appliance_id} className="rounded-xl border border-border bg-card p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-primary-tint/35 p-1">
                          <ApplianceIcon icon={item.icon} category={item.category} className="h-7 w-7" />
                        </div>
                        <div className="min-w-0">
                          <span className="font-mono text-xs font-semibold text-primary">
                            {item.appliance_id}
                          </span>
                          <p className="mt-0.5 font-semibold text-foreground truncate">
                            {getApplianceDisplayName(item)}
                          </p>
                          <p className="text-xs text-muted-foreground truncate">
                            {item.brand} &middot; {item.model_number} &middot; {item.category}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            SN {item.serial_number} &middot; Purchase:{' '}
                            {item.purchase_date_unknown
                              ? 'N/A'
                              : item.purchase_date
                                ? formatManilaDate(item.purchase_date)
                                : 'Not set'}
                          </p>
                        </div>
                      </div>
                      <StatusBadge status={item.registration_status} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Owner: <span className="font-medium text-foreground">{ownerLabel}</span>
                      {owner?.branch_location ? ` · ${owner.branch_location}` : ''}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5">
                      {item.registration_status !== 'verified' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => handleStatusChange(item.appliance_id, 'verified')}
                        >
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                          <span>Verify</span>
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="outline" onClick={() => openEdit(item)}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                      <ConfirmationDialog
                        trigger={
                          <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${item.appliance_id}`}>
                            <Trash2 className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                          </Button>
                        }
                        title={`Delete appliance ${item.appliance_id}?`}
                        description="Permanent deletion succeeds only when no repair tickets reference this appliance."
                        confirmLabel="Delete Record"
                        isPending={isPending}
                        onConfirm={() => handleDelete(item.appliance_id)}
                      />
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="hidden md:block">
              <Table regionLabel="Master appliance registrations" className="table-fixed w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[12%]">Appliance ID</TableHead>
                    <TableHead className="w-[18%]">Owner &amp; Branch</TableHead>
                    <TableHead className="w-[29%]">Unit Details</TableHead>
                    <TableHead className="w-[16%]">Serial &amp; Purchase</TableHead>
                    <TableHead className="w-[12%]">Status</TableHead>
                    <TableHead className="w-[13%] text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((item) => {
                    const owner = ownersById[item.customer_id]
                    const ownerLabel = owner ? `${owner.first_name} ${owner.last_name}`.trim() : item.customer_id
                    return (
                      <TableRow key={item.appliance_id}>
                        <TableCell className="font-mono text-xs font-semibold text-primary truncate">
                          {item.appliance_id}
                        </TableCell>
                        <TableCell className="min-w-0">
                          <p className="font-semibold text-foreground truncate" title={ownerLabel}>
                            {ownerLabel}
                          </p>
                          <p className="text-xs text-muted-foreground truncate" title={owner?.branch_location || '—'}>
                            {owner?.branch_location || '—'}
                          </p>
                        </TableCell>
                        <TableCell className="min-w-0">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-primary-tint/35 p-1">
                              <ApplianceIcon icon={item.icon} category={item.category} className="h-7 w-7" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-foreground truncate" title={getApplianceDisplayName(item)}>
                                {getApplianceDisplayName(item)}
                              </p>
                              <p className="text-xs text-muted-foreground truncate" title={`${item.brand} · ${item.model_number} · ${item.category}`}>
                                {item.brand} &middot; {item.model_number} &middot; {item.category}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="min-w-0">
                          <p className="font-mono text-xs truncate" title={item.serial_number}>{item.serial_number}</p>
                          <p className="text-xs text-muted-foreground truncate">
                            {item.purchase_date_unknown
                              ? 'N/A'
                              : item.purchase_date
                                ? formatManilaDate(item.purchase_date)
                                : 'No purchase date'}
                          </p>
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={item.registration_status} />
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {item.registration_status !== 'verified' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isPending}
                                onClick={() => handleStatusChange(item.appliance_id, 'verified')}
                              >
                                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                                <span>Verify</span>
                              </Button>
                            )}
                            {item.registration_status !== 'cancelled' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={isPending}
                                onClick={() => handleStatusChange(item.appliance_id, 'cancelled')}
                                aria-label={`Cancel ${item.appliance_id}`}
                              >
                                <XCircle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => openEdit(item)}
                              aria-label={`Edit ${item.appliance_id}`}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                            <ConfirmationDialog
                              trigger={
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`Delete ${item.appliance_id}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                                </Button>
                              }
                              title={`Delete appliance ${item.appliance_id}?`}
                              description="Permanent deletion succeeds only when no repair tickets reference this appliance."
                              confirmLabel="Delete Record"
                              isPending={isPending}
                              onConfirm={() => handleDelete(item.appliance_id)}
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
              itemLabel="appliances"
            />
          </>
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit Appliance (${editing.appliance_id})` : 'Add Master Appliance Record'}
            </DialogTitle>
            <DialogDescription>
              Manage customer appliance registration records and serial verification.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="adm-app-cust">Customer</Label>
              <Controller
                name="customer_id"
                control={form.control}
                render={({ field }) => (
                  <SearchableCombobox
                    id="adm-app-cust"
                    options={customerOptions}
                    value={field.value}
                    onValueChange={field.onChange}
                    onSearchChange={handleCustomerSearch}
                    isLoading={isSearchingCustomers}
                    selectedOptionFallback={selectedCustomerFallback}
                    placeholder="Search and select customer..."
                    searchPlaceholder="Type customer name, email, or ID..."
                    emptyMessage="No matching customers found."
                    ariaLabel="Customer"
                  />
                )}
              />
              {form.formState.errors.customer_id && (
                <p role="alert" className="text-xs text-destructive">
                  {form.formState.errors.customer_id.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adm-app-name">Appliance Name (Display Label)</Label>
              <Input
                id="adm-app-name"
                placeholder="e.g., Master Bedroom Daikin AC"
                {...form.register('appliance_name')}
              />
              {form.formState.errors.appliance_name && (
                <p role="alert" className="text-xs text-destructive">
                  {form.formState.errors.appliance_name.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adm-app-brand">Brand</Label>
              <Input id="adm-app-brand" list="adm-brands" {...form.register('brand')} />
              <datalist id="adm-brands">
                {APPLIANCE_BRAND_SUGGESTIONS.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
              {form.formState.errors.brand && (
                <p role="alert" className="text-xs text-destructive">
                  {form.formState.errors.brand.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="adm-app-cat" className="block">
                Appliance Type
              </Label>
              <Controller
                name="category"
                control={form.control}
                render={({ field }) => (
                  <ApplianceTypePicker
                    id="adm-app-cat"
                    value={field.value}
                    onChange={field.onChange}
                    placeholder="Pick Appliances"
                    ariaInvalid={Boolean(form.formState.errors.category)}
                  />
                )}
              />
              {form.formState.errors.category && (
                <p role="alert" className="text-xs text-destructive">
                  {form.formState.errors.category.message}
                </p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="adm-app-model">Model Number</Label>
                <Input id="adm-app-model" {...form.register('model_number')} />
                {form.formState.errors.model_number && (
                  <p role="alert" className="text-xs text-destructive">
                    {form.formState.errors.model_number.message}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adm-app-serial">Serial Number</Label>
                <Input id="adm-app-serial" {...form.register('serial_number')} />
                {form.formState.errors.serial_number && (
                  <p role="alert" className="text-xs text-destructive">
                    {form.formState.errors.serial_number.message}
                  </p>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="adm-app-date">Purchase Date</Label>
                <Input
                  id="adm-app-date"
                  type="date"
                  disabled={purchaseDateUnknown}
                  {...form.register('purchase_date')}
                />
                <label className="flex items-center gap-2 pt-1 text-xs text-muted-foreground cursor-pointer">
                  <Controller
                    name="purchase_date_unknown"
                    control={form.control}
                    render={({ field }) => (
                      <Checkbox
                        checked={Boolean(field.value)}
                        onCheckedChange={(v) => {
                          const checked = v === true
                          field.onChange(checked)
                          if (checked) {
                            form.setValue('purchase_date', '')
                          }
                        }}
                      />
                    )}
                  />
                  <span>Customer cannot recall purchase date (N/A)</span>
                </label>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adm-app-status">Registration Status</Label>
                <Controller
                  name="registration_status"
                  control={form.control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="adm-app-status">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {REGISTRATION_STATUSES.map((st) => (
                          <SelectItem key={st} value={st}>
                            {humanizeLabel(st)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adm-app-notes">Notes</Label>
              <Textarea id="adm-app-notes" {...form.register('notes')} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>{editing ? 'Update Appliance' : 'Save Appliance'}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
