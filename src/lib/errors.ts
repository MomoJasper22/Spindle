import { createAdminClient } from '@/lib/supabase/admin'

interface SupabaseLikeError {
  code?: string
  message?: string
  details?: string
  hint?: string
}

function extractRawError(error: unknown): { code?: string; message: string } {
  if (!error) return { message: '' }
  if (typeof error === 'string') return { message: error }
  if (error instanceof Error) {
    const maybeCode = (error as unknown as SupabaseLikeError).code
    return { code: maybeCode, message: error.message }
  }
  if (typeof error === 'object') {
    const e = error as SupabaseLikeError
    return {
      code: e.code,
      message: e.message ?? e.details ?? e.hint ?? '',
    }
  }
  return { message: String(error) }
}

/**
 * Maps raw Postgres, Supabase Auth, PayMongo, and network errors into clean user-facing messages.
 */
export function formatAppError(
  error: unknown,
  fallback = 'Something went wrong. Please try again.'
): string {
  const { code, message } = extractRawError(error)
  const lower = message.toLowerCase()

  if (code === '23505') {
    if (lower.includes('serial_number')) {
      return 'An appliance with this serial number already exists.'
    }
    if (lower.includes('email')) {
      return 'An account with this email address already exists.'
    }
    if (lower.includes('reference_no')) {
      return 'That payment reference number has already been recorded for this ticket.'
    }
    return 'This record already exists. Please check for duplicates.'
  }

  if (code === '23503') {
    return 'Cannot complete this action because related records depend on it.'
  }

  if (code === '23514') {
    return 'One or more submitted values violate system validation rules.'
  }

  if (code === '42501') {
    return 'You do not have permission to perform this action.'
  }

  if (code === 'PGRST116') {
    return 'The requested record could not be found.'
  }

  if (lower.includes('jwt') || lower.includes('token is expired') || lower.includes('not authenticated')) {
    return 'Your session expired. Please sign in again.'
  }

  if (lower.includes('fetch failed') || lower.includes('network') || lower.includes('econnrefused')) {
    return 'Network error while reaching the service. Please try again shortly.'
  }

  if (lower.includes('paymongo')) {
    return message
  }

  // Domain exceptions raised intentionally by our PostgreSQL RPCs / triggers
  if (
    message &&
    (code === 'P0001' ||
      /^(Unauthorized|Forbidden|Validation error|Double-booking|Capacity reached|Double-payment|Overpayment|Duplicate reference|Cannot|Final service price|Selected user|Appliance|Customer account|Repair ticket|Payment|Checkout session)/i.test(
        message
      ))
  ) {
    return message
  }

  if (message && !lower.includes('relation ') && !lower.includes('syntax error') && !lower.includes('pg_')) {
    return message
  }

  return fallback
}

/**
 * Best-effort server-side logger that writes operational failures as `system_error` notifications
 * for active full-access administrators. Never throws so callers can safely log inside catch blocks.
 */
export async function logServerError(options: {
  source: string
  error: unknown
  severity?: 'warning' | 'error' | 'critical'
  userId?: string | null
  context?: Record<string, unknown>
}): Promise<void> {
  try {
    const { code, message } = extractRawError(options.error)
    const admin = createAdminClient()

    const { data: adminRows } = await admin
      .from('users')
      .select('user_id, admin_permissions(permission)')
      .eq('user_type_id', 'UTP-ADMIN')
      .eq('is_active', true)

    const fullAdmins = (adminRows ?? []).filter(
      (a) => !Array.isArray(a.admin_permissions) || a.admin_permissions.length === 0
    )

    if (fullAdmins.length === 0) return

    const notifSeverity = options.severity === 'warning' ? 'warning' : 'error'
    const cleanSource = options.source.slice(0, 100)
    const cleanCode = code ? code.slice(0, 50) : null
    const cleanMessage = message || 'Unknown server error'
    const rows = fullAdmins.map((a) => ({
      recipient_id: a.user_id,
      actor_id: options.userId ?? null,
      type: 'system_error',
      severity: notifSeverity,
      title: `System Error: ${cleanSource}`.slice(0, 160),
      message: cleanMessage,
      entity_type: 'system',
      entity_id: null,
      action_url: '/admin/notifications?tab=errors',
      error_source: cleanSource,
      error_code: cleanCode,
      error_context: options.context ?? {},
      resolved_at: null,
    }))

    await admin.from('notifications').insert(rows)
  } catch {
    // Logging must never break user-facing error responses
  }
}
