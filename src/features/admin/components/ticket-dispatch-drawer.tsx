'use client'

import * as React from 'react'
import { useForm, Controller, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Loader2,
  MapPin,
  Phone,
  Receipt,
  RotateCcw,
  Save,
  UserCheck,
  Wrench,
  XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog'
import { toast } from '@/lib/toast'
import { StatusBadge, TicketSourceBadge } from '@/components/shared/status-badge'
import {
  APPOINTMENT_STATUSES,
  PAYMENT_METHODS,
  REPAIR_PRIORITIES,
  REPAIR_STATUSES,
  SERVICE_BRANCHES,
  SERVICE_TYPES,
  TICKET_SOURCES,
  TICKET_SOURCE_LABELS,
  TIME_SLOTS,
  getApplianceDisplayName,
  type AppointmentStatus,
  type PaymentMethod,
  type TimeSlot,
} from '@/lib/constants'
import {
  formatAddress,
  formatFullName,
  formatManilaDate,
  formatPHPhone,
  formatPHP,
  getManilaTodayISO,
  humanizeLabel,
} from '@/lib/formatters'
import { getTicketPaymentSummary } from '@/lib/payments'
import { PRIORITY_DEFINITIONS, computeRecommendedPriority } from '@/lib/priority'
import { cn } from '@/lib/utils'
import type {
  AppointmentDetailView,
  PaymentDetailView,
  RepairDetailView,
  UserWithRole,
} from '@/types/database'
import {
  adminAssignTechnicianAction,
  adminCancelPaymentAction,
  adminRecordPaymentAction,
  adminRequestRefundAction,
  adminUpdateAppointmentAction,
  adminUpdateRepairAction,
  adminVerifyPaymentAction,
} from '../actions/admin-actions'
import { getBookedSlotsForDateAction } from '../actions/admin-query-actions'
import {
  adminRecordPaymentSchema,
  adminUpdateRepairSchema,
  type AdminRecordPaymentInput,
  type AdminUpdateRepairInput,
} from '../schemas/admin-schemas'

export type AdminDrawerTab = 'dispatch' | 'repair' | 'billing'

export interface BookedSlotItem {
  technician_id: string
  time_slot: string
  ticket_id: string
}

interface TicketDispatchDrawerProps {
  ticket: RepairDetailView | null
  appointment: AppointmentDetailView | null
  payments: PaymentDetailView[]
  technicians: UserWithRole[]
  bookedSlots: BookedSlotItem[]
  open: boolean
  initialTab?: AdminDrawerTab
  onOpenChange: (open: boolean) => void
  onMutated?: () => void
}

export function TicketDispatchDrawer(props: TicketDispatchDrawerProps) {
  if (!props.ticket) return null
  return (
    <TicketDispatchDrawerBody
      key={`${props.ticket.ticket_id}:${props.initialTab ?? 'dispatch'}`}
      {...props}
      ticket={props.ticket}
    />
  )
}

interface TicketDispatchDrawerBodyProps extends TicketDispatchDrawerProps {
  ticket: RepairDetailView
}

function TicketDispatchDrawerBody({
  ticket,
  appointment,
  payments,
  technicians,
  bookedSlots,
  open,
  initialTab = 'dispatch',
  onOpenChange,
  onMutated,
}: TicketDispatchDrawerBodyProps) {
  const [activeTab, setActiveTab] = React.useState<AdminDrawerTab>(initialTab)
  const [isPending, startTransition] = React.useTransition()
  const [dateBookedSlots, setDateBookedSlots] = React.useState<BookedSlotItem[]>(bookedSlots)

  // Dispatch form local state initialized directly from props
  const [selectedTechId, setSelectedTechId] = React.useState(
    () => ticket.technician_id ?? technicians[0]?.user_id ?? ''
  )
  const [selectedDate, setSelectedDate] = React.useState(
    () => appointment?.scheduled_date ?? ticket.scheduled_date
  )
  const [selectedSlot, setSelectedSlot] = React.useState<TimeSlot>(
    () => (appointment?.time_slot ?? ticket.time_slot ?? TIME_SLOTS[0]) as TimeSlot
  )
  const [aptStatus, setAptStatus] = React.useState<AppointmentStatus>(
    () => (appointment?.appointment_status ?? ticket.appointment_status ?? 'requested') as AppointmentStatus
  )
  const [aptRemarks, setAptRemarks] = React.useState(
    () => appointment?.remarks ?? ticket.appointment_remarks ?? ''
  )
  const [aptBranch, setAptBranch] = React.useState(
    () =>
      appointment?.branch_name ??
      ticket.service_branch ??
      ticket.customer_branch ??
      SERVICE_BRANCHES[0]
  )

  const initialSummary = getTicketPaymentSummary(ticket)

  const repairForm = useForm<AdminUpdateRepairInput>({
    resolver: zodResolver(adminUpdateRepairSchema),
    mode: 'onBlur',
    defaultValues: {
      ticket_id: ticket.ticket_id,
      status: ticket.status === 'awaiting_deposit' ? 'pending' : ticket.status,
      priority: ticket.priority,
      ticket_source: ticket.ticket_source ?? 'walk_in',
      is_urgent_safety: Boolean(ticket.is_urgent_safety),
      diagnostic_notes: ticket.diagnostic_notes ?? '',
      estimated_cost_php: Number(ticket.estimated_cost_php ?? 0),
      final_cost_php: ticket.final_cost_php !== null ? Number(ticket.final_cost_php) : null,
    },
  })

  const paymentForm = useForm<AdminRecordPaymentInput>({
    resolver: zodResolver(adminRecordPaymentSchema),
    mode: 'onBlur',
    defaultValues: {
      ticket_id: ticket.ticket_id,
      payment_method: 'Cash',
      amount_php: initialSummary.payableRemaining > 0 ? initialSummary.payableRemaining : 0,
      installment_no: null,
      reference_no: '',
      remarks: '',
      verify_immediately: true,
    },
  })

  const selectedPayMethod = useWatch({ control: paymentForm.control, name: 'payment_method' })

  const summary = getTicketPaymentSummary(ticket)
  const serviceLabel =
    SERVICE_TYPES.find((s) => s.value === ticket.service_type)?.label ?? ticket.service_type
  const recommended = computeRecommendedPriority({
    applianceCategory: ticket.appliance_category,
    serviceType: ticket.service_type,
    scheduledDate: ticket.scheduled_date,
    issueDescription: ticket.issue_description,
    isUrgentSafety: ticket.is_urgent_safety,
  })
  const address =
    appointment?.service_address ??
    ticket.service_address ??
    formatAddress({
      street: ticket.customer_address_street,
      barangay: ticket.customer_address_barangay,
      city: ticket.customer_address_city,
      province: ticket.customer_address_province,
      zip: ticket.customer_address_zip_code,
    })

  const isClosed = ticket.status === 'completed' || ticket.status === 'cancelled'
  const activeAppointmentId = appointment?.appointment_id ?? ticket.appointment_id ?? null

  function getTechDailyLoad(techId: string): number {
    return dateBookedSlots.filter(
      (a) => a.technician_id === techId && a.ticket_id !== ticket?.ticket_id
    ).length
  }

  async function handleDateChange(nextDate: string) {
    setSelectedDate(nextDate)
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      try {
        const slots = await getBookedSlotsForDateAction(nextDate)
        setDateBookedSlots(slots)
      } catch {
        setDateBookedSlots([])
      }
    }
  }

  function handleDispatchSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!ticket || !selectedTechId) return
    startTransition(async () => {
      const result = await adminAssignTechnicianAction({
        ticket_id: ticket.ticket_id,
        technician_id: selectedTechId,
        scheduled_date: selectedDate,
        time_slot: selectedSlot,
      })
      if (result.success) {
        toast.success(result.message)
        onMutated?.()
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleAppointmentUpdate(nextStatus?: AppointmentStatus) {
    if (!activeAppointmentId) return
    startTransition(async () => {
      const result = await adminUpdateAppointmentAction({
        appointment_id: activeAppointmentId,
        appointment_status: nextStatus ?? aptStatus,
        scheduled_date: selectedDate,
        time_slot: selectedSlot,
        branch_name: (SERVICE_BRANCHES as readonly string[]).includes(aptBranch)
          ? (aptBranch as (typeof SERVICE_BRANCHES)[number])
          : undefined,
        remarks: aptRemarks,
      })
      if (result.success) {
        toast.success(result.message)
        onMutated?.()
      } else {
        toast.error(result.error)
      }
    })
  }

  function onRepairSubmit(values: AdminUpdateRepairInput) {
    startTransition(async () => {
      const result = await adminUpdateRepairAction(values)
      if (result.success) {
        toast.success(result.message)
        onMutated?.()
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleCancelTicket() {
    if (!ticket) return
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
        onMutated?.()
      } else {
        toast.error(result.error)
      }
    })
  }

  function onRecordPaymentSubmit(values: AdminRecordPaymentInput) {
    startTransition(async () => {
      const result = await adminRecordPaymentAction(values)
      if (result.success) {
        toast.success(result.message)
        paymentForm.reset({
          ticket_id: ticket!.ticket_id,
          payment_method: 'Cash',
          amount_php: 0,
          installment_no: null,
          reference_no: '',
          remarks: '',
          verify_immediately: true,
        })
        onMutated?.()
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleVerifyPayment(paymentId: string) {
    if (!ticket) return
    startTransition(async () => {
      const result = await adminVerifyPaymentAction(ticket.ticket_id, paymentId)
      if (result.success) {
        toast.success(result.message)
        onMutated?.()
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleCancelPayment(paymentId: string) {
    startTransition(async () => {
      const result = await adminCancelPaymentAction(paymentId)
      if (result.success) {
        toast.success(result.message)
        onMutated?.()
      } else {
        toast.error(result.error)
      }
    })
  }

  function handleInitiateRefund() {
    if (!ticket) return
    startTransition(async () => {
      const result = await adminRequestRefundAction(ticket.ticket_id)
      if (result.success) {
        toast.success(result.message)
        onMutated?.()
      } else {
        toast.error(result.error)
      }
    })
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-xl overflow-y-auto p-0 flex flex-col">
        <SheetHeader className="border-b border-border bg-[#141B29] px-5 py-4 text-[#F8F7F4]">
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <span className="font-mono text-xs font-bold text-teal-300">{ticket.ticket_id}</span>
            <StatusBadge status={ticket.status} />
            <StatusBadge status={ticket.priority} showIcon={false} />
            <TicketSourceBadge source={ticket.ticket_source} />
          </div>
          <SheetTitle className="text-left text-lg text-white">
            {ticket.customer_first_name} {ticket.customer_last_name} — {getApplianceDisplayName(ticket)}
          </SheetTitle>
          <SheetDescription className="text-left text-xs text-slate-300">
            {serviceLabel} &middot; {ticket.appliance_brand} Model {ticket.appliance_model_number} ({ticket.appliance_serial_number})
          </SheetDescription>
        </SheetHeader>

        {/* Streamlined Tab Strip */}
        <div
          role="tablist"
          aria-label="Ticket management sections"
          className="grid grid-cols-3 border-b border-border bg-muted/40 px-4 py-2 gap-1"
        >
          {(
            [
              { id: 'dispatch', label: 'Dispatch & Slot', icon: UserCheck },
              { id: 'repair', label: 'Ticket & Priority', icon: Wrench },
              { id: 'billing', label: `Billing (${payments.length})`, icon: Receipt },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors',
                  active
                    ? 'bg-card text-primary shadow-xs border border-border'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Context Strip */}
          <div className="rounded-xl border border-border bg-muted/30 p-3.5 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                {formatManilaDate(selectedDate)} &middot; {selectedSlot}
              </span>
              {ticket.customer_phone && (
                <a
                  href={`tel:${ticket.customer_phone.replace(/\s+/g, '')}`}
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  <Phone className="h-3 w-3" aria-hidden="true" />
                  <span>{formatPHPhone(ticket.customer_phone)}</span>
                </a>
              )}
            </div>
            <p className="flex items-start gap-1.5 text-muted-foreground">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>{address}</span>
            </p>
            <p className="text-foreground/90 pt-1 border-t border-dashed border-border">
              <span className="font-semibold">Issue:</span> {ticket.issue_description}
            </p>
          </div>

          {activeTab === 'dispatch' && (
            <div className="space-y-5">
              <form onSubmit={handleDispatchSubmit} className="space-y-4 rounded-xl border border-border bg-card p-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-heading text-sm font-bold text-foreground flex items-center gap-1.5">
                    <CalendarClock className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span>Assign Technician &amp; Lock Time Slot</span>
                  </h3>
                  {appointment && <StatusBadge status={appointment.appointment_status} />}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="drawer-tech">Technician</Label>
                  <Select value={selectedTechId} onValueChange={setSelectedTechId} disabled={isClosed}>
                    <SelectTrigger id="drawer-tech">
                      <SelectValue placeholder="Select technician" />
                    </SelectTrigger>
                    <SelectContent>
                      {technicians.map((tech) => {
                        const load = getTechDailyLoad(tech.user_id)
                        return (
                          <SelectItem key={tech.user_id} value={tech.user_id}>
                            {formatFullName(tech)} — {tech.branch_location || 'Unassigned'} ({load} visit{load === 1 ? '' : 's'} that day)
                          </SelectItem>
                        )
                      })}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="drawer-date">Visit Date</Label>
                    <Input
                      id="drawer-date"
                      type="date"
                      min={getManilaTodayISO()}
                      value={selectedDate}
                      disabled={isClosed}
                      onChange={(e) => void handleDateChange(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="drawer-slot">Time Slot (PHT)</Label>
                    <Select
                      value={selectedSlot}
                      disabled={isClosed}
                      onValueChange={(v) => setSelectedSlot(v as TimeSlot)}
                    >
                      <SelectTrigger id="drawer-slot">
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
                  </div>
                </div>

                {!isClosed && (
                  <Button type="submit" disabled={isPending || !selectedTechId} className="w-full">
                    {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    <UserCheck className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {ticket.technician_id ? 'Update Technician & Lock Slot' : 'Assign & Confirm Visit'}
                    </span>
                  </Button>
                )}
              </form>

              {activeAppointmentId && (
                <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                  <h3 className="font-heading text-sm font-bold text-foreground">
                    Appointment Status &amp; Arrival Notes
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="drawer-apt-status">Appointment Status</Label>
                      <Select
                        value={aptStatus}
                        disabled={isClosed}
                        onValueChange={(v) => setAptStatus(v as AppointmentStatus)}
                      >
                        <SelectTrigger id="drawer-apt-status">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {APPOINTMENT_STATUSES.map((st) => (
                            <SelectItem key={st} value={st}>
                              {humanizeLabel(st)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="drawer-apt-branch">Service Branch</Label>
                      <Select
                        value={aptBranch}
                        disabled={isClosed}
                        onValueChange={(v) => setAptBranch(v)}
                      >
                        <SelectTrigger id="drawer-apt-branch">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SERVICE_BRANCHES.map((branch) => (
                            <SelectItem key={branch} value={branch}>
                              {branch}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="drawer-apt-remarks">Gate / Arrival Remarks</Label>
                      <Input
                        id="drawer-apt-remarks"
                        value={aptRemarks}
                        disabled={isClosed}
                        onChange={(e) => setAptRemarks(e.target.value)}
                      />
                    </div>
                  </div>
                  {!isClosed && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isPending}
                        onClick={() => handleAppointmentUpdate()}
                      >
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Save Appointment Details</span>
                      </Button>
                      {aptStatus === 'requested' && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={isPending}
                          onClick={() => handleAppointmentUpdate('confirmed')}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Confirm Slot</span>
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'repair' && (
            <form onSubmit={repairForm.handleSubmit(onRepairSubmit)} className="space-y-4" noValidate>
              <div className="rounded-xl border border-teal-200 bg-primary-tint/40 p-3 text-xs space-y-1">
                <p className="font-semibold text-foreground">
                  Rule-based priority suggestion: <span className="uppercase text-primary">{recommended.priority}</span>{' '}
                  ({PRIORITY_DEFINITIONS[recommended.priority].slaTarget})
                </p>
                <p className="text-muted-foreground">{recommended.reason}</p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="drw-status">Status</Label>
                  <Controller
                    name="status"
                    control={repairForm.control}
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="drw-status">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {REPAIR_STATUSES.map((s) => (
                            <SelectItem key={s} value={s}>
                              {humanizeLabel(s)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="drw-prio">Priority</Label>
                  <Controller
                    name="priority"
                    control={repairForm.control}
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="drw-prio">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {REPAIR_PRIORITIES.map((p) => (
                            <SelectItem key={p} value={p}>
                              {PRIORITY_DEFINITIONS[p].label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="drw-source">Intake Channel</Label>
                  <Controller
                    name="ticket_source"
                    control={repairForm.control}
                    render={({ field }) => (
                      <Select value={field.value ?? 'walk_in'} onValueChange={field.onChange}>
                        <SelectTrigger id="drw-source">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TICKET_SOURCES.map((src) => (
                            <SelectItem key={src} value={src}>
                              {TICKET_SOURCE_LABELS[src]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs cursor-pointer">
                <Controller
                  name="is_urgent_safety"
                  control={repairForm.control}
                  render={({ field }) => (
                    <Checkbox
                      checked={Boolean(field.value)}
                      onCheckedChange={(v) => field.onChange(v === true)}
                    />
                  )}
                />
                <span className="font-medium text-foreground">
                  Urgent Safety / Critical Breakdown Flag
                </span>
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="drw-est">Estimated Cost (PHP)</Label>
                  <Input
                    id="drw-est"
                    type="number"
                    step="0.01"
                    min="0"
                    {...repairForm.register('estimated_cost_php', { valueAsNumber: true })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="drw-final">Final Cost (PHP)</Label>
                  <Input
                    id="drw-final"
                    type="number"
                    step="0.01"
                    min="0"
                    {...repairForm.register('final_cost_php', {
                      setValueAs: (v) => (v === '' || v === null ? null : Number(v)),
                    })}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="drw-notes">Diagnostic Notes</Label>
                <Textarea id="drw-notes" rows={3} {...repairForm.register('diagnostic_notes')} />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                {!isClosed ? (
                  <ConfirmationDialog
                    trigger={
                      <Button type="button" variant="ghost" className="text-destructive">
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                        <span>Cancel Ticket</span>
                      </Button>
                    }
                    title={`Cancel repair ticket ${ticket.ticket_id}?`}
                    description="Marks this repair ticket and its active appointments as cancelled."
                    confirmLabel="Cancel Ticket"
                    isPending={isPending}
                    onConfirm={handleCancelTicket}
                  />
                ) : (
                  <span />
                )}

                <Button type="submit" disabled={isPending}>
                  {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <Save className="h-4 w-4" aria-hidden="true" />
                  <span>Save Ticket Changes</span>
                </Button>
              </div>
            </form>
          )}

          {activeTab === 'billing' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 rounded-xl border border-border bg-muted/30 p-3 text-xs">
                <div>
                  <p className="text-muted-foreground">Estimated</p>
                  <p className="mt-0.5 font-semibold tabular-nums">{formatPHP(ticket.estimated_cost_php)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Final Bill</p>
                  <p className="mt-0.5 font-semibold tabular-nums">
                    {ticket.final_cost_php !== null ? formatPHP(ticket.final_cost_php) : 'Pending'}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Service Fee</p>
                  <p className="mt-0.5 font-semibold tabular-nums" title="Non-refundable booking/dispatch fee">
                    {formatPHP(summary.serviceFeePhp)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Verified Paid</p>
                  <p className="mt-0.5 font-semibold tabular-nums text-emerald-700">
                    {formatPHP(summary.verifiedPaid)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Remaining</p>
                  <p className="mt-0.5 font-bold tabular-nums text-primary">
                    {formatPHP(summary.payableRemaining)}
                  </p>
                </div>
              </div>

              {(summary.refundRequestedPhp > 0 || summary.refundedPhp > 0) && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-ink">
                  {summary.refundRequestedPhp > 0 && (
                    <span className="font-semibold">
                      Refund Requested: {formatPHP(summary.refundRequestedPhp)} (settle in Payment Ledger)
                    </span>
                  )}
                  {summary.refundedPhp > 0 && (
                    <span className="font-semibold text-emerald-800">
                      Refunded: {formatPHP(summary.refundedPhp)}
                    </span>
                  )}
                </div>
              )}

              {ticket.status === 'cancelled' && summary.canRequestRefund && (
                <div className="rounded-xl border border-primary/30 bg-primary-tint/40 p-3.5 text-xs space-y-2.5">
                  <div>
                    <p className="font-semibold text-foreground">
                      Eligible for Partial Refund ({formatPHP(summary.refundableRemainingPhp)})
                    </p>
                    <p className="mt-0.5 text-muted-foreground">
                      After deducting the non-refundable {formatPHP(summary.serviceFeePhp)} service fee from {formatPHP(summary.verifiedPaid)} verified paid, {formatPHP(summary.refundableRemainingPhp)} can be refunded. Open Payment Ledger after initiating to finalize disbursement.
                    </p>
                  </div>
                  <ConfirmationDialog
                    trigger={
                      <Button type="button" size="sm" disabled={isPending}>
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Initiate Refund ({formatPHP(summary.refundableRemainingPhp)})</span>
                      </Button>
                    }
                    title={`Initiate refund for ${ticket.ticket_id}?`}
                    description={`Flags ${formatPHP(summary.refundableRemainingPhp)} as Refund Requested (preserving the non-refundable ${formatPHP(summary.serviceFeePhp)} service fee). Disbursement can then be finalized in Payment Ledger.`}
                    confirmLabel="Initiate Refund"
                    isPending={isPending}
                    onConfirm={handleInitiateRefund}
                  />
                </div>
              )}

              <div className="space-y-2">
                <h3 className="font-heading text-sm font-bold text-foreground">Recorded Payments</h3>
                {payments.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    No payments recorded for this ticket yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-border rounded-xl border border-border bg-card">
                    {payments.map((pay) => (
                      <li key={pay.payment_id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-primary">{pay.payment_id}</span>
                            <StatusBadge status={pay.payment_status} />
                          </div>
                          <p className="mt-1 font-semibold tabular-nums text-foreground">
                            {formatPHP(pay.amount_php)} &middot; {pay.payment_method || 'Online'}
                          </p>
                          <p className="text-muted-foreground">
                            {formatManilaDate(pay.payment_date)}
                            {pay.reference_no ? ` · Ref: ${pay.reference_no}` : ''}
                          </p>
                          {Number(pay.refund_amount_php ?? 0) > 0 && (
                            <p className="mt-0.5 text-[11px] font-medium text-amber-ink">
                              Refund {pay.payment_status === 'refunded' ? 'Processed' : 'Requested'}:{' '}
                              {formatPHP(pay.refund_amount_php)}
                              {pay.refund_reference_no ? ` · Refund Ref: ${pay.refund_reference_no}` : ''}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {pay.payment_status === 'pending_verification' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={isPending}
                              onClick={() => handleVerifyPayment(pay.payment_id)}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Verify</span>
                            </Button>
                          )}
                          {pay.payment_status !== 'cancelled' &&
                            pay.payment_status !== 'refunded' &&
                            pay.payment_status !== 'refund_requested' && (
                              <ConfirmationDialog
                                trigger={
                                  <Button type="button" size="sm" variant="ghost" aria-label={`Cancel ${pay.payment_id}`}>
                                    <XCircle className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                                  </Button>
                                }
                                title={`Cancel payment ${pay.payment_id}?`}
                                description="Marks this payment as cancelled and recalculates ticket balance."
                                confirmLabel="Cancel Payment"
                                isPending={isPending}
                                onConfirm={() => handleCancelPayment(pay.payment_id)}
                              />
                            )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {!isClosed && summary.canRecordFieldPayment && (
                <form
                  onSubmit={paymentForm.handleSubmit(onRecordPaymentSubmit)}
                  className="space-y-3 rounded-xl border border-border bg-card p-4"
                  noValidate
                >
                  <h3 className="font-heading text-sm font-bold text-foreground flex items-center gap-1.5">
                    <CreditCard className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span>Record Payment for Ticket</span>
                  </h3>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="drw-pay-method">Method</Label>
                      <Controller
                        name="payment_method"
                        control={paymentForm.control}
                        render={({ field }) => (
                          <Select
                            value={field.value}
                            onValueChange={(v) => field.onChange(v as PaymentMethod)}
                          >
                            <SelectTrigger id="drw-pay-method">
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
                      <Label htmlFor="drw-pay-amount">Amount (PHP)</Label>
                      <Input
                        id="drw-pay-amount"
                        type="number"
                        step="0.01"
                        min="1"
                        {...paymentForm.register('amount_php', { valueAsNumber: true })}
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="drw-pay-ref">
                        Reference No. {selectedPayMethod !== 'Cash' && <span className="text-destructive">*</span>}
                      </Label>
                      <Input id="drw-pay-ref" {...paymentForm.register('reference_no')} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="drw-pay-rem">Remarks</Label>
                      <Input id="drw-pay-rem" {...paymentForm.register('remarks')} />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <Controller
                      name="verify_immediately"
                      control={paymentForm.control}
                      render={({ field }) => (
                        <Checkbox
                          checked={field.value}
                          onCheckedChange={(v) => field.onChange(v === true)}
                        />
                      )}
                    />
                    <span>Verify immediately (auto-completes ticket when final bill is settled)</span>
                  </label>

                  <Button type="submit" disabled={isPending} className="w-full">
                    {isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    <span>Record Payment</span>
                  </Button>
                </form>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
