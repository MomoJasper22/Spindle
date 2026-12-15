'use server'

import { updateTag } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { requireAuthenticatedUser } from '@/lib/auth/session'
import { formatAppError, logServerError } from '@/lib/errors'
import type { NotificationRow } from '@/types/database'

export type NotificationActionResult =
  | { success: true; updatedCount?: number }
  | { success: false; error: string }

export async function markNotificationReadAction(
  notificationId: string
): Promise<NotificationActionResult> {
  const profile = await requireAuthenticatedUser({ allowUnonboarded: true })
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('rpc_mark_notifications_read', {
    p_notification_id: notificationId,
  })

  if (error) {
    await logServerError({
      source: 'markNotificationReadAction',
      error,
      userId: profile.user_id,
      context: { notificationId },
    })
    return { success: false, error: formatAppError(error, 'Could not mark notification as read.') }
  }

  updateTag(`notifications:${profile.user_id}`)
  updateTag('notifications')
  return { success: true, updatedCount: typeof data === 'number' ? data : 1 }
}

export async function markAllNotificationsReadAction(): Promise<NotificationActionResult> {
  const profile = await requireAuthenticatedUser({ allowUnonboarded: true })
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('rpc_mark_notifications_read', {
    p_notification_id: null,
  })

  if (error) {
    await logServerError({
      source: 'markAllNotificationsReadAction',
      error,
      userId: profile.user_id,
    })
    return { success: false, error: formatAppError(error, 'Could not mark notifications as read.') }
  }

  updateTag(`notifications:${profile.user_id}`)
  updateTag('notifications')
  return { success: true, updatedCount: typeof data === 'number' ? data : 0 }
}

export async function resolveErrorNotificationAction(
  notificationId: string
): Promise<NotificationActionResult> {
  const profile = await requireAuthenticatedUser()
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('rpc_resolve_error_notification', {
    p_notification_id: notificationId,
  })

  if (error) {
    await logServerError({
      source: 'resolveErrorNotificationAction',
      error,
      userId: profile.user_id,
      context: { notificationId },
    })
    return { success: false, error: formatAppError(error, 'Could not resolve system error alert.') }
  }

  updateTag(`notifications:${profile.user_id}`)
  updateTag('notifications')
  return { success: true, updatedCount: typeof data === 'number' ? data : 1 }
}

export async function fetchMyNotificationsAction(limit = 100): Promise<NotificationRow[]> {
  const profile = await requireAuthenticatedUser({ allowUnonboarded: true })
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('recipient_id', profile.user_id)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    await logServerError({
      source: 'fetchMyNotificationsAction',
      error,
      userId: profile.user_id,
      severity: 'warning',
    })
    return []
  }

  return (data ?? []) as NotificationRow[]
}
