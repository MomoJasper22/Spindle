import 'server-only'
import { revalidateTag, updateTag } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { AdminFeatureKey, NotificationSeverity } from '@/lib/constants'
import { logServerError } from '@/lib/errors'

export interface NotificationDispatchItem {
  recipient_id: string
  actor_id?: string | null
  type: string
  severity?: NotificationSeverity
  title: string
  message: string
  entity_type?: 'user' | 'appliance' | 'repair' | 'appointment' | 'payment' | 'technician' | 'system' | null
  entity_id?: string | null
  action_url?: string | null
}

function expireNotificationTag(tag: string) {
  try {
    updateTag(tag)
  } catch {
    try {
      revalidateTag(tag, { expire: 0 })
    } catch {
      // Ignore outside request context
    }
  }
}

export function revalidateNotificationTags(recipientIds: Array<string | null | undefined>) {
  const unique = new Set(recipientIds.filter((id): id is string => Boolean(id)))
  for (const recipientId of unique) {
    expireNotificationTag(`notifications:${recipientId}`)
  }
  if (unique.size > 0) {
    expireNotificationTag('notifications')
  }
}

/**
 * Inserts one or more notifications safely using the admin client.
 * Never throws so notification delivery failures never break core business workflows.
 */
export async function dispatchNotifications(items: NotificationDispatchItem[]): Promise<void> {
  const valid = items.filter((item) => item.recipient_id && item.title.trim())
  if (valid.length === 0) return

  try {
    const admin = createAdminClient()
    const payload = valid.map((item) => ({
      recipient_id: item.recipient_id,
      actor_id: item.actor_id ?? null,
      type: item.type,
      severity: item.severity ?? 'info',
      title: item.title.slice(0, 160),
      message: item.message,
      entity_type: item.entity_type ?? null,
      entity_id: item.entity_id ?? null,
      action_url: item.action_url ?? null,
    }))

    const { error } = await admin.from('notifications').insert(payload)
    if (error) {
      await logServerError({
        source: 'dispatchNotifications',
        error,
        severity: 'warning',
        context: { count: valid.length, types: valid.map((v) => v.type) },
      })
      return
    }

    revalidateNotificationTags(valid.map((v) => v.recipient_id))
  } catch (err) {
    await logServerError({
      source: 'dispatchNotifications',
      error: err,
      severity: 'warning',
    })
  }
}

/**
 * Notifies all active administrators who have access to `requiredFeature` (excluding `actorId`).
 */
export async function notifyAdminsServer(options: {
  actorId?: string | null
  requiredFeature?: AdminFeatureKey
  type: string
  severity?: NotificationSeverity
  title: string
  message: string
  entity_type?: NotificationDispatchItem['entity_type']
  entity_id?: string | null
  action_url?: string | null
}): Promise<void> {
  try {
    const admin = createAdminClient()
    const { data: admins, error } = await admin
      .from('users')
      .select('user_id, admin_permissions(permission)')
      .eq('user_type_id', 'UTP-ADMIN')
      .eq('is_active', true)

    if (error || !admins) {
      if (error) {
        await logServerError({ source: 'notifyAdminsServer', error, severity: 'warning' })
      }
      return
    }

    const recipients = admins
      .filter((a) => {
        if (options.actorId && a.user_id === options.actorId) return false
        if (!options.requiredFeature) return true
        const permRows = Array.isArray(a.admin_permissions)
          ? (a.admin_permissions as Array<{ permission?: string }>)
              .map((p) => p.permission)
              .filter((p): p is AdminFeatureKey => Boolean(p))
          : []
        if (permRows.length === 0) return true
        return permRows.includes(options.requiredFeature)
      })
      .map((a) => a.user_id as string)

    if (recipients.length === 0) return

    await dispatchNotifications(
      recipients.map((recipient_id) => ({
        recipient_id,
        actor_id: options.actorId ?? null,
        type: options.type,
        severity: options.severity ?? 'info',
        title: options.title,
        message: options.message,
        entity_type: options.entity_type ?? null,
        entity_id: options.entity_id ?? null,
        action_url: options.action_url ?? null,
      }))
    )
  } catch (err) {
    await logServerError({
      source: 'notifyAdminsServer',
      error: err,
      severity: 'warning',
    })
  }
}
