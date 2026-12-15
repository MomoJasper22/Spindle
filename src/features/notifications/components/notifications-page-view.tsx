'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  AlertOctagon,
  ArrowUpRight,
  Bell,
  CheckCheck,
  CheckCircle2,
  Circle,
  Search,
  ShieldAlert,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { formatManilaDateTime } from '@/lib/formatters'
import { cn } from '@/lib/utils'
import type { NotificationRow } from '@/types/database'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { EmptyState } from '@/components/shared/empty-state'
import { FormBanner } from '@/components/shared/form-banner'
import {
  fetchMyNotificationsAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  resolveErrorNotificationAction,
} from '@/features/notifications/actions/notification-actions'

type FilterTab = 'all' | 'unread' | 'payments' | 'jobs' | 'errors'

interface NotificationsPageViewProps {
  userId: string
  initialNotifications: NotificationRow[]
  title?: string
  subtitle?: string
  showSystemErrors?: boolean
  initialTab?: string
}

const SEVERITY_BADGE_MAP: Record<
  NotificationRow['severity'],
  { label: string; dotClass: string; badgeVariant: 'sky' | 'emerald' | 'amber' | 'rose' }
> = {
  info: { label: 'Update', dotClass: 'bg-sky-500', badgeVariant: 'sky' },
  success: { label: 'Confirmed', dotClass: 'bg-emerald-500', badgeVariant: 'emerald' },
  warning: { label: 'Action', dotClass: 'bg-amber-500', badgeVariant: 'amber' },
  error: { label: 'Alert', dotClass: 'bg-rose-500', badgeVariant: 'rose' },
}

function isPaymentOrRefundNotification(item: NotificationRow): boolean {
  return (
    item.entity_type === 'payment' ||
    item.type.includes('payment') ||
    item.type.includes('refund')
  )
}

function isJobOrBookingNotification(item: NotificationRow): boolean {
  return (
    item.entity_type === 'repair' ||
    item.entity_type === 'appointment' ||
    item.entity_type === 'appliance' ||
    item.type.includes('ticket') ||
    item.type.includes('technician') ||
    item.type.includes('appliance')
  )
}

export function NotificationsPageView({
  userId,
  initialNotifications,
  title = 'Notifications',
  subtitle = 'Real-time updates across bookings, service visits, payments, and refunds.',
  showSystemErrors = false,
  initialTab,
}: NotificationsPageViewProps) {
  const router = useRouter()
  const [liveNotifications, setLiveNotifications] = React.useState<NotificationRow[] | null>(null)
  const [readIds, setReadIds] = React.useState<Set<string>>(() => new Set())
  const [resolvedIds, setResolvedIds] = React.useState<Set<string>>(() => new Set())
  const [markedAllRead, setMarkedAllRead] = React.useState(false)
  const [search, setSearch] = React.useState('')
  const [tab, setTab] = React.useState<FilterTab>(
    initialTab === 'errors' && showSystemErrors ? 'errors' : 'all'
  )
  const [feedback, setFeedback] = React.useState<{
    type: 'success' | 'error'
    message: string
  } | null>(null)
  const [isPending, startTransition] = React.useTransition()

  React.useEffect(() => {
    let channel: ReturnType<ReturnType<typeof createClient>['channel']> | null = null
    let supabase: ReturnType<typeof createClient> | null = null
    try {
      supabase = createClient()
      channel = supabase
        .channel(`notifications-page:${userId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'notifications',
            filter: `recipient_id=eq.${userId}`,
          },
          async () => {
            try {
              const latest = await fetchMyNotificationsAction(100)
              setLiveNotifications(latest)
              setMarkedAllRead(false)
              setReadIds(new Set())
              setResolvedIds(new Set())
            } catch {
              // Ignore transient refresh failures
            }
          }
        )
        .subscribe()
    } catch {
      // Realtime optional if browser client is unavailable
    }

    return () => {
      if (supabase && channel) {
        void supabase.removeChannel(channel)
      }
    }
  }, [userId])

  const notifications = React.useMemo(() => {
    const base = liveNotifications ?? initialNotifications
    return base.map((n) => ({
      ...n,
      is_read: markedAllRead || readIds.has(n.notification_id) ? true : n.is_read,
      resolved: resolvedIds.has(n.notification_id) ? true : Boolean(n.resolved),
    }))
  }, [liveNotifications, initialNotifications, markedAllRead, readIds, resolvedIds])

  const unreadCount = notifications.filter((n) => !n.is_read).length
  const unresolvedErrorCount = notifications.filter(
    (n) => n.type === 'system_error' && !n.resolved
  ).length

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    return notifications.filter((item) => {
      if (tab === 'unread' && item.is_read) return false
      if (tab === 'payments' && !isPaymentOrRefundNotification(item)) return false
      if (tab === 'jobs' && !isJobOrBookingNotification(item)) return false
      if (tab === 'errors' && item.type !== 'system_error') return false

      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        item.message.toLowerCase().includes(q) ||
        (item.entity_id ?? '').toLowerCase().includes(q) ||
        (item.error_source ?? '').toLowerCase().includes(q) ||
        (item.error_code ?? '').toLowerCase().includes(q)
      )
    })
  }, [notifications, search, tab])

  function handleMarkAllRead() {
    if (unreadCount === 0) return
    setFeedback(null)
    setMarkedAllRead(true)
    startTransition(async () => {
      const res = await markAllNotificationsReadAction()
      if (!res.success) {
        setFeedback({ type: 'error', message: res.error })
        return
      }
      router.refresh()
    })
  }

  function handleMarkSingleRead(item: NotificationRow) {
    if (item.is_read) return
    setFeedback(null)
    setReadIds((prev) => new Set(prev).add(item.notification_id))
    startTransition(async () => {
      const res = await markNotificationReadAction(item.notification_id)
      if (!res.success) {
        setFeedback({ type: 'error', message: res.error })
      }
    })
  }

  function handleResolveError(notificationId: string) {
    setFeedback(null)
    setResolvedIds((prev) => new Set(prev).add(notificationId))
    setReadIds((prev) => new Set(prev).add(notificationId))
    startTransition(async () => {
      const res = await resolveErrorNotificationAction(notificationId)
      if (!res.success) {
        setFeedback({ type: 'error', message: res.error })
        return
      }
      setFeedback({ type: 'success', message: 'System error alert marked as resolved.' })
      router.refresh()
    })
  }

  const tabs: Array<{ key: FilterTab; label: string; count?: number }> = [
    { key: 'all', label: 'All', count: notifications.length },
    { key: 'unread', label: 'Unread', count: unreadCount },
    { key: 'jobs', label: 'Bookings & Jobs' },
    { key: 'payments', label: 'Payments & Refunds' },
    ...(showSystemErrors
      ? [{ key: 'errors' as const, label: 'System Errors', count: unresolvedErrorCount }]
      : []),
  ]

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {unreadCount > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              onClick={handleMarkAllRead}
            >
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
              <span>Mark all read ({unreadCount})</span>
            </Button>
          )}
        </div>
      </div>

      {feedback && <FormBanner type={feedback.type} message={feedback.message} />}

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Notification filters">
          {tabs.map((item) => {
            const active = tab === item.key
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.key)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors',
                  active
                    ? 'border-primary bg-primary text-white shadow-xs'
                    : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                <span>{item.label}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={cn(
                      'inline-flex min-w-4.5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold',
                      active
                        ? 'bg-white/20 text-white'
                        : item.key === 'errors'
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-muted text-foreground'
                    )}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search updates, ticket ID..."
            aria-label="Search notifications"
            className="pl-9"
          />
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          {filtered.length === 0 ? (
            <EmptyState
              icon={tab === 'errors' ? ShieldAlert : Bell}
              title={
                tab === 'unread'
                  ? 'All caught up'
                  : tab === 'errors'
                    ? 'No system error alerts'
                    : 'No notifications match your filter'
              }
              description={
                tab === 'unread'
                  ? 'You have read all incoming notifications.'
                  : 'Try switching filters or clearing your search query.'
              }
            />
          ) : (
            <div className="divide-y divide-border">
              {filtered.map((item) => {
                const sev = SEVERITY_BADGE_MAP[item.severity] ?? SEVERITY_BADGE_MAP.info
                const isSystemError = item.type === 'system_error'
                const hasErrorContext =
                  isSystemError &&
                  item.error_context &&
                  Object.keys(item.error_context).length > 0

                return (
                  <div
                    key={item.notification_id}
                    className={cn(
                      'flex flex-col gap-3 p-4 sm:p-5 transition-colors sm:flex-row sm:items-start sm:justify-between',
                      !item.is_read && 'bg-primary-tint/25'
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span
                        className={cn(
                          'mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full',
                          sev.dotClass
                        )}
                        aria-hidden="true"
                      />

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-foreground">{item.title}</p>
                          <Badge variant={sev.badgeVariant}>{sev.label}</Badge>
                          {!item.is_read && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                              <Circle className="h-2 w-2 fill-current" aria-hidden="true" />
                              Unread
                            </span>
                          )}
                          {isSystemError && (
                            <Badge variant={item.resolved ? 'emerald' : 'rose'}>
                              {item.resolved ? 'Resolved' : 'Unresolved'}
                            </Badge>
                          )}
                          {item.entity_id && (
                            <span className="font-mono text-[11px] font-medium text-muted-foreground">
                              {item.entity_id}
                            </span>
                          )}
                        </div>

                        <p className="text-xs sm:text-sm text-muted-foreground whitespace-pre-wrap">
                          {item.message}
                        </p>

                        {isSystemError && (item.error_source || item.error_code) && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-muted-foreground">
                            {item.error_source && (
                              <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-mono">
                                <AlertOctagon className="h-3 w-3 text-rose-600" aria-hidden="true" />
                                {item.error_source}
                              </span>
                            )}
                            {item.error_code && (
                              <span className="rounded bg-rose-50 px-2 py-0.5 font-mono text-rose-700">
                                Code: {item.error_code}
                              </span>
                            )}
                          </div>
                        )}

                        {hasErrorContext && (
                          <details className="pt-1 text-xs">
                            <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                              Error diagnostics context
                            </summary>
                            <pre className="mt-1.5 overflow-x-auto rounded-lg border border-border bg-muted/50 p-2.5 text-[11px] text-foreground">
                              {JSON.stringify(item.error_context, null, 2)}
                            </pre>
                          </details>
                        )}

                        <p className="text-[11px] text-muted-foreground">
                          {formatManilaDateTime(item.created_at)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pl-5 sm:pl-0 sm:shrink-0">
                      {!item.is_read && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isPending}
                          onClick={() => handleMarkSingleRead(item)}
                          className="h-8 text-xs"
                        >
                          Mark read
                        </Button>
                      )}

                      {isSystemError && showSystemErrors && !item.resolved && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isPending}
                          onClick={() => handleResolveError(item.notification_id)}
                          className="h-8 text-xs border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Mark Resolved</span>
                        </Button>
                      )}

                      {item.action_url && !item.action_url.includes('/notifications') && (
                        <Button asChild size="sm" variant="outline" className="h-8 text-xs">
                          <Link
                            href={item.action_url}
                            onClick={() => {
                              if (!item.is_read) {
                                handleMarkSingleRead(item)
                              }
                            }}
                          >
                            <span>Open</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
