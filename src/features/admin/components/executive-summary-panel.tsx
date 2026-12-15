import * as React from 'react'
import Link from 'next/link'
import { ArrowRight, Clock, CreditCard, ShieldCheck, Users, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusBadge } from '@/components/shared/status-badge'
import { NotificationsFeed } from '@/features/notifications/components/notifications-feed'
import { REPAIR_STATUSES } from '@/lib/constants'
import { formatPHP, humanizeLabel } from '@/lib/formatters'
import type {
  CustomerApplianceRow,
  NotificationRow,
  PaymentDetailView,
  RepairDetailView,
  UserWithRole,
} from '@/types/database'

interface ExecutiveSummaryPanelProps {
  users: UserWithRole[]
  appliances: CustomerApplianceRow[]
  repairs: RepairDetailView[]
  payments: PaymentDetailView[]
  notifications: NotificationRow[]
}

export function ExecutiveSummaryPanel({
  users,
  appliances,
  repairs,
  payments,
  notifications,
}: ExecutiveSummaryPanelProps) {
  const settledPayments = payments.filter((p) =>
    ['verified', 'refund_requested', 'refunded'].includes(p.payment_status)
  )
  const verifiedRevenue = settledPayments.reduce(
    (sum, p) =>
      sum +
      Number(p.amount_php) -
      (p.payment_status === 'refunded' ? Number(p.refund_amount_php ?? 0) : 0),
    0
  )

  const activeRepairs = repairs.filter((r) => !['completed', 'cancelled'].includes(r.status)).length
  const pendingAppliances = appliances.filter(
    (a) => a.registration_status === 'pending_verification'
  ).length
  const pendingPayments = payments.filter((p) => p.payment_status === 'pending_verification').length
  const totalPendingVerifications = pendingAppliances + pendingPayments

  const activeTechUsers = users.filter(
    (u) => u.user_type_id === 'UTP-TECH' && u.is_active
  ).length

  const kpis = [
    {
      label: 'Revenue Collected',
      href: '/admin/revenue',
      value: formatPHP(verifiedRevenue),
      sub: `${settledPayments.length} settled payments`,
      icon: CreditCard,
      accent: 'text-emerald-700 bg-emerald-50',
    },
    {
      label: 'Active Repair Tickets',
      href: '/admin/repairs',
      value: String(activeRepairs),
      sub: `${repairs.length} total tickets logged`,
      icon: Wrench,
      accent: 'text-primary bg-primary-tint',
    },
    {
      label: 'Active Technicians',
      href: '/admin/technicians',
      value: String(activeTechUsers),
      sub: 'Registered field roster',
      icon: Users,
      accent: 'text-teal-700 bg-teal-50',
    },
    {
      label: 'Pending Verifications',
      href: pendingPayments > 0 ? '/admin/payments' : '/admin/appliances',
      value: String(totalPendingVerifications),
      sub: `${pendingAppliances} appliances · ${pendingPayments} payments`,
      icon: ShieldCheck,
      accent: 'text-amber-700 bg-amber-50',
    },
  ]

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {kpis.map((item) => {
          const Icon = item.icon
          return (
            <Link key={item.label} href={item.href} prefetch={true} className="group block h-full">
              <Card className="h-full transition-colors group-hover:border-primary/50">
                <CardContent standalone className="flex h-full flex-col justify-between gap-2 p-3.5 sm:p-5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {item.label}
                    </p>
                    <div className={`flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg ${item.accent}`}>
                      <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                    </div>
                  </div>
                  <div className="space-y-0.5 sm:space-y-1">
                    <p className="font-heading text-lg sm:text-2xl font-bold text-foreground tabular-nums whitespace-nowrap">
                      {item.value}
                    </p>
                    <p className="text-[11px] sm:text-xs text-muted-foreground">{item.sub}</p>
                  </div>
                </CardContent>
              </Card>
            </Link>
          )
        })}
      </div>

      {(pendingAppliances > 0 || pendingPayments > 0 || activeRepairs > 0) && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <span className="font-semibold text-foreground mr-2">Quick dispatch queues:</span>
          {pendingPayments > 0 && (
            <Button asChild size="sm" variant="outline">
              <Link href="/admin/payments" prefetch={true}>
                <span>Verify Payments ({pendingPayments})</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
          {pendingAppliances > 0 && (
            <Button asChild size="sm" variant="outline">
              <Link href="/admin/appliances" prefetch={true}>
                <span>Verify Appliances ({pendingAppliances})</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
          <Button asChild size="sm" variant="ghost">
            <Link href="/admin/repairs?view=unassigned" prefetch={true}>
              <span>Needs Dispatch ({repairs.filter((r) => !['completed', 'cancelled'].includes(r.status) && !r.technician_id).length})</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href="/admin/repairs" prefetch={true}>
              <span>Manage Repairs ({activeRepairs} active)</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Tickets by Lifecycle Stage</span>
            </CardTitle>
            <CardDescription>Live distribution across all Philippine service branches.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {REPAIR_STATUSES.map((status) => {
              const count = repairs.filter((r) => r.status === status).length
              const pct = repairs.length > 0 ? Math.round((count / repairs.length) * 100) : 0
              return (
                <Link
                  key={status}
                  href={`/admin/repairs?status=${status}`}
                  prefetch={true}
                  aria-label={`View ${humanizeLabel(status)} repair tickets (${count})`}
                  className="group -mx-2 block space-y-1 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-center justify-between text-xs">
                    <StatusBadge
                      status={status}
                      className="transition-transform group-hover:scale-[1.02]"
                    />
                    <span className="font-semibold text-foreground tabular-nums">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </Link>
              )
            })}
          </CardContent>
        </Card>

        <div className="lg:col-span-2">
          <NotificationsFeed
            notifications={notifications}
            title="Operations Notifications"
            description="Live alerts for new bookings, dispatches, field updates, and payment verifications."
            audience="staff"
          />
        </div>
      </div>
    </div>
  )
}
