import * as React from 'react'
import Link from 'next/link'
import { ArrowRight, Clock, CreditCard, ShieldCheck, Users, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusBadge } from '@/components/shared/status-badge'
import { NotificationsFeed } from '@/features/notifications/components/notifications-feed'
import { REPAIR_STATUSES } from '@/lib/constants'
import { formatPHP, humanizeLabel } from '@/lib/formatters'
import type { AdminDashboardSummary } from '@/lib/data/portal-data'
import type { NotificationRow } from '@/types/database'

interface ExecutiveSummaryPanelProps {
  summary: AdminDashboardSummary
  notifications: NotificationRow[]
}

export function ExecutiveSummaryPanel({
  summary,
  notifications,
}: ExecutiveSummaryPanelProps) {
  const totalPendingVerifications =
    summary.pending_appliances_count + summary.pending_payments_count

  const kpis = [
    {
      label: 'Revenue Collected',
      href: '/admin/revenue',
      value: formatPHP(summary.verified_revenue_php),
      sub: `${summary.settled_payment_count} settled payments`,
      icon: CreditCard,
      accent: 'text-emerald-700 bg-emerald-50',
    },
    {
      label: 'Active Repair Tickets',
      href: '/admin/repairs',
      value: String(summary.active_repairs_count),
      sub: `${summary.total_repairs_count} total tickets logged`,
      icon: Wrench,
      accent: 'text-primary bg-primary-tint',
    },
    {
      label: 'Active Technicians',
      href: '/admin/technicians',
      value: String(summary.active_technicians_count),
      sub: 'Registered field roster',
      icon: Users,
      accent: 'text-teal-700 bg-teal-50',
    },
    {
      label: 'Pending Verifications',
      href:
        summary.pending_payments_count > 0
          ? '/admin/payments?status=pending_verification'
          : '/admin/appliances?status=pending_verification',
      value: String(totalPendingVerifications),
      sub: `${summary.pending_appliances_count} appliances · ${summary.pending_payments_count} payments`,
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

      {(summary.pending_appliances_count > 0 ||
        summary.pending_payments_count > 0 ||
        summary.active_repairs_count > 0) && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <span className="font-semibold text-foreground mr-2">Quick dispatch queues:</span>
          {summary.pending_payments_count > 0 && (
            <Button asChild size="sm" variant="outline">
              <Link href="/admin/payments?status=pending_verification" prefetch={true}>
                <span>Verify Payments ({summary.pending_payments_count})</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
          {summary.pending_appliances_count > 0 && (
            <Button asChild size="sm" variant="outline">
              <Link href="/admin/appliances?status=pending_verification" prefetch={true}>
                <span>Verify Appliances ({summary.pending_appliances_count})</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
          <Button asChild size="sm" variant="ghost">
            <Link href="/admin/repairs?view=unassigned" prefetch={true}>
              <span>Needs Dispatch ({summary.unassigned_repairs_count})</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href="/admin/repairs" prefetch={true}>
              <span>Manage Repairs ({summary.active_repairs_count} active)</span>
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
              const count = Number(summary.status_counts[status] ?? 0)
              const pct =
                summary.total_repairs_count > 0
                  ? Math.round((count / summary.total_repairs_count) * 100)
                  : 0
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
