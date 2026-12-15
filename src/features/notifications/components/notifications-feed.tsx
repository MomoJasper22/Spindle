'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Bell, CheckCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/shared/empty-state'
import { ScrollableList } from '@/components/shared/scrollable-list'
import { formatManilaDateTime } from '@/lib/formatters'
import { cn } from '@/lib/utils'
import type { NotificationRow } from '@/types/database'
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from '../actions/notification-actions'

interface NotificationsFeedProps {
  notifications: NotificationRow[]
  title?: string
  description?: string
  audience?: 'customer' | 'staff'
}

const SEVERITY_BORDER_CLASS: Record<NotificationRow['severity'], string> = {
  info: 'border-l-sky-500',
  success: 'border-l-emerald-500',
  warning: 'border-l-amber-500',
  error: 'border-l-rose-500',
}

export function NotificationsFeed({
  notifications,
  title = 'Recent Notifications',
  description = 'Real-time updates across bookings, dispatches, and payments.',
}: NotificationsFeedProps) {
  const router = useRouter()
  const [readIds, setReadIds] = React.useState<Set<string>>(() => new Set())
  const [markedAllRead, setMarkedAllRead] = React.useState(false)
  const [isPending, startTransition] = React.useTransition()

  const items = React.useMemo(
    () =>
      notifications.map((n) =>
        markedAllRead || readIds.has(n.notification_id)
          ? { ...n, read_at: n.read_at ?? new Date().toISOString() }
          : n
      ),
    [notifications, markedAllRead, readIds]
  )

  const unreadCount = items.filter((n) => !n.read_at).length

  function handleMarkAll() {
    setMarkedAllRead(true)
    startTransition(async () => {
      await markAllNotificationsReadAction()
      router.refresh()
    })
  }

  function handleClick(item: NotificationRow) {
    if (!item.read_at) {
      setReadIds((prev) => new Set(prev).add(item.notification_id))
      startTransition(async () => {
        await markNotificationReadAction(item.notification_id)
      })
    }
    if (item.action_url) {
      router.push(item.action_url)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>{title}</span>
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        {unreadCount > 0 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={handleMarkAll}
            className="text-xs text-primary shrink-0"
          >
            <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Mark all read</span>
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <EmptyState
            icon={Bell}
            title="No notifications yet"
            description="When tickets are created, technicians are dispatched, or payments are updated, notifications will show up here."
          />
        ) : (
          <ScrollableList regionLabel={title} maxHeightClassName="max-h-[26rem]" className="pr-1">
            <ul className="space-y-2.5">
              {items.map((item) => (
                <li key={item.notification_id}>
                  <button
                    type="button"
                    onClick={() => handleClick(item)}
                    className={cn(
                      'flex w-full flex-col gap-1 rounded-xl border border-border border-l-4 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between sm:gap-4',
                      SEVERITY_BORDER_CLASS[item.severity] ?? 'border-l-sky-500',
                      !item.read_at ? 'bg-primary-tint/30' : 'bg-card'
                    )}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-foreground">{item.title}</p>
                        {!item.read_at && (
                          <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary-foreground">
                            New
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">{item.message}</p>
                    </div>
                    <time
                      dateTime={item.created_at}
                      className="shrink-0 text-xs text-muted-foreground tabular-nums"
                    >
                      {formatManilaDateTime(item.created_at)}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          </ScrollableList>
        )}
      </CardContent>
    </Card>
  )
}
