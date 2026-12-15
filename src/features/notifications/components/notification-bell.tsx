'use client'

import * as React from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Bell } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import type { NotificationRow } from '@/types/database'
import { fetchMyNotificationsAction } from '../actions/notification-actions'

interface NotificationBellProps {
  userId: string
  initialNotifications: NotificationRow[]
  href: string
  variant?: 'light' | 'dark'
}

export function NotificationBell({
  userId,
  initialNotifications,
  href,
  variant = 'light',
}: NotificationBellProps) {
  const pathname = usePathname()
  const [liveNotifications, setLiveNotifications] = React.useState<NotificationRow[] | null>(null)

  React.useEffect(() => {
    let channel: ReturnType<ReturnType<typeof createClient>['channel']> | null = null
    let supabase: ReturnType<typeof createClient> | null = null
    try {
      supabase = createClient()
      channel = supabase
        .channel(`notifications-bell:${userId}`)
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
              const latest = await fetchMyNotificationsAction(30)
              setLiveNotifications(latest)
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

  const notifications = liveNotifications ?? initialNotifications
  const unreadCount = notifications.filter((n) => !n.is_read).length
  const active = pathname === href || pathname.startsWith(`${href}/`)

  return (
    <Link
      href={href}
      prefetch={true}
      aria-current={active ? 'page' : undefined}
      aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
      className={cn(
        'relative inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active
          ? variant === 'dark'
            ? 'border-teal-400 bg-primary text-white'
            : 'border-primary bg-primary-tint text-primary'
          : variant === 'dark'
            ? 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700 hover:text-white'
            : 'border-border bg-card text-foreground hover:bg-muted'
      )}
    >
      <Bell className="h-4 w-4" aria-hidden="true" />
      {unreadCount > 0 && (
        <span className="absolute -right-1 -top-1 inline-flex min-w-4.5 h-4.5 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-none text-white shadow-xs">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </Link>
  )
}
