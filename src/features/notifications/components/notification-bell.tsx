'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Bell, CheckCheck, Circle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { formatManilaDateTime } from '@/lib/formatters'
import { cn } from '@/lib/utils'
import type { NotificationRow } from '@/types/database'
import {
  fetchMyNotificationsAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from '../actions/notification-actions'

interface NotificationBellProps {
  userId: string
  initialNotifications: NotificationRow[]
  variant?: 'light' | 'dark'
  align?: 'left' | 'right'
}

const SEVERITY_DOT_CLASS: Record<NotificationRow['severity'], string> = {
  info: 'bg-sky-500',
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
  error: 'bg-rose-500',
}

export function NotificationBell({
  userId,
  initialNotifications,
  variant = 'light',
  align = 'right',
}: NotificationBellProps) {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const [liveNotifications, setLiveNotifications] = React.useState<NotificationRow[] | null>(null)
  const [readIds, setReadIds] = React.useState<Set<string>>(() => new Set())
  const [markedAllRead, setMarkedAllRead] = React.useState(false)
  const [isPending, startTransition] = React.useTransition()
  const containerRef = React.useRef<HTMLDivElement>(null)

  const notifications = React.useMemo(() => {
    const base = liveNotifications ?? initialNotifications
    return base.map((n) =>
      markedAllRead || readIds.has(n.notification_id) ? { ...n, is_read: true } : n
    )
  }, [liveNotifications, initialNotifications, markedAllRead, readIds])

  React.useEffect(() => {
    if (!open) return
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  React.useEffect(() => {
    let channel: ReturnType<ReturnType<typeof createClient>['channel']> | null = null
    let supabase: ReturnType<typeof createClient> | null = null
    try {
      supabase = createClient()
      channel = supabase
        .channel(`notifications:${userId}`)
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
              const latest = await fetchMyNotificationsAction()
              setLiveNotifications(latest)
              setMarkedAllRead(false)
              setReadIds(new Set())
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

  const unreadCount = notifications.filter((n) => !n.is_read).length

  function handleMarkAllRead() {
    if (unreadCount === 0) return
    setMarkedAllRead(true)
    startTransition(async () => {
      await markAllNotificationsReadAction()
      router.refresh()
    })
  }

  function handleItemClick(item: NotificationRow) {
    if (!item.is_read) {
      setReadIds((prev) => new Set(prev).add(item.notification_id))
      startTransition(async () => {
        await markNotificationReadAction(item.notification_id)
      })
    }
    setOpen(false)
    if (item.action_url) {
      router.push(item.action_url)
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-expanded={open}
        className={cn(
          'relative inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          variant === 'dark'
            ? 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700 hover:text-white'
            : 'border-border bg-card text-foreground hover:bg-muted'
        )}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex min-w-4.5 h-4.5 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-none text-white shadow-xs">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications panel"
          className={cn(
            'absolute z-50 mt-2 w-80 sm:w-96 overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-xl',
            align === 'left' ? 'left-0' : 'right-0'
          )}
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div>
              <p className="font-heading text-sm font-bold text-foreground">Notifications</p>
              <p className="text-[11px] text-muted-foreground">
                {unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
              </p>
            </div>
            {unreadCount > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isPending}
                onClick={handleMarkAllRead}
                className="h-7 px-2 text-xs text-primary"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mark all read</span>
              </Button>
            )}
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-border">
            {notifications.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Bell className="mx-auto h-6 w-6 text-muted-foreground/60" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-foreground">No notifications yet</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Updates on tickets, dispatches, and payments will appear here.
                </p>
              </div>
            ) : (
              notifications.map((item) => (
                <button
                  key={item.notification_id}
                  type="button"
                  onClick={() => handleItemClick(item)}
                  className={cn(
                    'flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60',
                    !item.is_read && 'bg-primary-tint/35'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                      SEVERITY_DOT_CLASS[item.severity] ?? 'bg-sky-500'
                    )}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-foreground">{item.title}</p>
                      {!item.is_read && (
                        <Circle className="h-2 w-2 shrink-0 fill-primary text-primary" aria-hidden="true" />
                      )}
                    </div>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{item.message}</p>
                    <p className="text-[11px] text-muted-foreground/80 tabular-nums">
                      {formatManilaDateTime(item.created_at)}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
