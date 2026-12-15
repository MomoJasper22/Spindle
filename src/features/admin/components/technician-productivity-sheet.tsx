'use client'

import * as React from 'react'
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Pencil,
  UserCheck,
  Wrench,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { ScrollableList } from '@/components/shared/scrollable-list'
import { StatusBadge } from '@/components/shared/status-badge'
import { UserAvatar } from '@/components/shared/user-avatar'
import { getApplianceDisplayName } from '@/lib/constants'
import {
  formatFullName,
  formatManilaDate,
  formatPHPhone,
  formatPHP,
  getManilaTodayISO,
} from '@/lib/formatters'
import type {
  AppointmentDetailView,
  PaymentDetailView,
  RepairDetailView,
  UserWithRole,
} from '@/types/database'

interface TechnicianProductivitySheetProps {
  technician: UserWithRole | null
  repairs: RepairDetailView[]
  appointments: AppointmentDetailView[]
  payments: PaymentDetailView[]
  isLoading?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onEditCredentials: (tech: UserWithRole) => void
  onDispatchTicket: (techId: string) => void
  canDispatch: boolean
}

function formatDurationMs(ms: number): string {
  if (ms <= 0 || !Number.isFinite(ms)) return '0m'
  const totalMinutes = Math.floor(ms / 60000)
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const mins = totalMinutes % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m`
}

export function TechnicianProductivitySheet({
  technician,
  repairs,
  appointments,
  payments,
  isLoading = false,
  open,
  onOpenChange,
  onEditCredentials,
  onDispatchTicket,
  canDispatch,
}: TechnicianProductivitySheetProps) {
  if (!technician) return null

  const todayISO = getManilaTodayISO()
  const monthPrefix = todayISO.slice(0, 7)

  const techRepairs = repairs.filter((r) => r.technician_id === technician.user_id)
  const techTicketIds = new Set(techRepairs.map((r) => r.ticket_id))
  const techAppointments = appointments.filter((a) => a.technician_id === technician.user_id)
  const techPayments = payments.filter(
    (p) =>
      p.payment_status !== 'cancelled' &&
      (p.received_by === technician.user_id ||
        (p.ticket_id ? techTicketIds.has(p.ticket_id) : false))
  )

  const nonCancelledRepairs = techRepairs.filter((r) => r.status !== 'cancelled')
  const activeRepairs = nonCancelledRepairs.filter((r) => r.status !== 'completed')
  const completedRepairs = nonCancelledRepairs.filter((r) => r.status === 'completed')
  const completedThisMonth = completedRepairs.filter(
    (r) => r.completed_at?.startsWith(monthPrefix) || r.updated_at.startsWith(monthPrefix)
  )

  const completionRate =
    nonCancelledRepairs.length > 0
      ? Math.round((completedRepairs.length / nonCancelledRepairs.length) * 100)
      : 0

  const turnaroundDurations = completedRepairs
    .map((r) => {
      const start = new Date(r.created_at).getTime()
      const end = new Date(r.completed_at ?? r.updated_at).getTime()
      return end > start ? end - start : 0
    })
    .filter((ms) => ms > 0)

  const avgTurnaroundMs =
    turnaroundDurations.length > 0
      ? turnaroundDurations.reduce((a, b) => a + b, 0) / turnaroundDurations.length
      : 0

  const todaysVisits = techAppointments.filter(
    (a) => a.scheduled_date === todayISO && a.appointment_status !== 'cancelled'
  )
  const completedVisits = techAppointments.filter((a) => a.appointment_status === 'completed')
  const rescheduledVisits = techAppointments.filter((a) => a.appointment_status === 'rescheduled')

  const verifiedCollectedPhp = techPayments
    .filter((p) => p.payment_status === 'verified')
    .reduce((sum, p) => sum + Number(p.amount_php), 0)

  const pendingCollectedPhp = techPayments
    .filter((p) => p.payment_status === 'pending_verification')
    .reduce((sum, p) => sum + Number(p.amount_php), 0)

  const fullName = formatFullName(technician)
  const specializations = technician.specializations ?? []
  const proposedSpecs = technician.proposed_specializations ?? []

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[min(40rem,96dvw)] space-y-5">
        <SheetHeader>
          <div className="flex items-start gap-3.5 pr-4">
            <UserAvatar
              avatarUrl={technician.avatar_url}
              avatarPosition={technician.avatar_position}
              name={fullName}
              size="lg"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-semibold text-primary">
                  {technician.user_id}
                </span>
                <StatusBadge status={technician.is_active ? 'active' : 'inactive'} />
              </div>
              <SheetTitle className="truncate">
                {fullName}
                {technician.nickname && (
                  <span className="ml-2 text-sm font-medium text-muted-foreground">
                    ({technician.nickname})
                  </span>
                )}
              </SheetTitle>
              <SheetDescription>
                {technician.branch_location || 'Unassigned Branch'} &middot;{' '}
                {formatPHPhone(technician.phone)} &middot; Cert:{' '}
                <span className="font-mono">{technician.certification_no || 'None'}</span>
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              onOpenChange(false)
              onEditCredentials(technician)
            }}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit Credentials &amp; Specializations</span>
          </Button>
          {canDispatch && technician.is_active && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onOpenChange(false)
                onDispatchTicket(technician.user_id)
              }}
            >
              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dispatch Ticket</span>
            </Button>
          )}
        </div>

        {/* Productivity KPI Grid */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-3.5 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-semibold uppercase tracking-wider">Jobs Completed</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            </div>
            <p className="font-heading text-2xl font-bold tabular-nums text-foreground">
              {completedRepairs.length}
              <span className="ml-1.5 text-xs font-medium text-muted-foreground">
                ({completedThisMonth.length} this month)
              </span>
            </p>
            <p className="text-xs text-muted-foreground">
              {completionRate}% completion across {nonCancelledRepairs.length} assigned tickets
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-3.5 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-semibold uppercase tracking-wider">Daily Load</span>
              <CalendarClock className="h-4 w-4 text-primary" aria-hidden="true" />
            </div>
            <p className="font-heading text-2xl font-bold tabular-nums text-foreground">
              {todaysVisits.length}
              <span className="ml-1.5 text-xs font-medium text-muted-foreground">today</span>
            </p>
            <p className="text-xs text-muted-foreground">
              {activeRepairs.length} active in queue &middot; {completedVisits.length} visits done ({rescheduledVisits.length} rescheduled)
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-3.5 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-semibold uppercase tracking-wider">Avg. Turnaround</span>
              <Clock className="h-4 w-4 text-sky-600" aria-hidden="true" />
            </div>
            <p className="font-heading text-2xl font-bold tabular-nums text-foreground">
              {turnaroundDurations.length > 0 ? formatDurationMs(avgTurnaroundMs) : '—'}
            </p>
            <p className="text-xs text-muted-foreground">
              Across {completedRepairs.length} completed ticket{completedRepairs.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-3.5 space-y-1">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-semibold uppercase tracking-wider">Collections Handled</span>
              <CreditCard className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            </div>
            <p className="font-heading text-2xl font-bold tabular-nums text-foreground">
              {formatPHP(verifiedCollectedPhp)}
            </p>
            <p className="text-xs text-muted-foreground">
              Pending verification: {formatPHP(pendingCollectedPhp)}
            </p>
          </div>
        </div>

        {/* Specializations & Proposed Review */}
        <div className="space-y-2.5">
          <h3 className="flex items-center gap-2 font-heading text-sm font-semibold text-foreground">
            <Wrench className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Specializations</span>
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {specializations.length > 0 ? (
              specializations.map((spec) => (
                <Badge key={spec} variant="outline">
                  {spec}
                </Badge>
              ))
            ) : (
              <span className="text-xs text-muted-foreground">No specializations assigned yet.</span>
            )}
          </div>
          {proposedSpecs.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-1.5">
              <p className="text-xs font-semibold text-amber-ink">
                Proposed by Technician (Pending Admin Review)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {proposedSpecs.map((spec) => (
                  <Badge key={spec} variant="amber">
                    {spec}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-muted/20 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
            <span>Loading technician productivity metrics...</span>
          </div>
        ) : null}

        <Separator />

        {/* Recent Assigned Tickets */}
        <div className="space-y-2.5">
          <h3 className="font-heading text-sm font-semibold text-foreground">
            Recent Assigned Tickets
          </h3>
          {techRepairs.length === 0 ? (
            <p className="text-xs text-muted-foreground">No repair tickets assigned yet.</p>
          ) : (
            <ScrollableList
              regionLabel="Assigned repair tickets"
              maxHeightClassName="max-h-56"
              className="border border-border bg-card"
            >
              <ul className="divide-y divide-border px-3.5">
                {techRepairs.map((ticket) => (
                  <li key={ticket.ticket_id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-primary">{ticket.ticket_id}</p>
                      <p className="truncate text-foreground">
                        {ticket.customer_first_name} {ticket.customer_last_name} &middot;{' '}
                        {getApplianceDisplayName(ticket)}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <StatusBadge status={ticket.status} />
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {formatManilaDate(ticket.scheduled_date)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </ScrollableList>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
