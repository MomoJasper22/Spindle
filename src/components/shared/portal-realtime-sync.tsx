'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import type { UserRole } from '@/lib/constants'

interface PortalRealtimeSyncProps {
  role: UserRole
  userId: string
}

/**
 * Keeps Admin, Technician, and Customer portals synchronized live when tickets,
 * appointments, payments, or notifications change in another session.
 */
export function PortalRealtimeSync({ role, userId }: PortalRealtimeSyncProps) {
  const router = useRouter()

  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let supabase: ReturnType<typeof createClient> | null = null
    let channel: ReturnType<ReturnType<typeof createClient>['channel']> | null = null

    const scheduleRefresh = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        router.refresh()
      }, 600)
    }

    try {
      supabase = createClient()
      const repairFilter =
        role === 'customer'
          ? `customer_id=eq.${userId}`
          : role === 'technician'
            ? `technician_id=eq.${userId}`
            : undefined

      const aptFilter =
        role === 'customer'
          ? `customer_id=eq.${userId}`
          : role === 'technician'
            ? `technician_id=eq.${userId}`
            : undefined

      channel = supabase.channel(`portal-sync:${role}:${userId}`)

      channel = channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'repair',
          ...(repairFilter ? { filter: repairFilter } : {}),
        },
        scheduleRefresh
      )

      channel = channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'appointments',
          ...(aptFilter ? { filter: aptFilter } : {}),
        },
        scheduleRefresh
      )

      channel = channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'payments',
        },
        scheduleRefresh
      )

      channel.subscribe()
    } catch {
      // Gracefully no-op if Realtime is disabled or client is offline
    }

    return () => {
      if (timer) clearTimeout(timer)
      if (supabase && channel) {
        void supabase.removeChannel(channel)
      }
    }
  }, [role, userId, router])

  return null
}
