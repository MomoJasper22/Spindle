import 'server-only'
import { cacheLife, cacheTag } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import type {
  AppointmentDetailView,
  CustomerApplianceRow,
  NotificationRow,
  PaymentDetailView,
  RepairDetailView,
} from '@/types/database'

const PORTAL_CACHE = { stale: 300, revalidate: 120, expire: 900 } as const

// ---------------------------------------------------------------------------
// Customer Portal Queries
// ---------------------------------------------------------------------------

export async function getCustomerAppliances(customerId: string): Promise<CustomerApplianceRow[]> {
  'use cache: private'
  cacheTag('customer-appliances', `customer-appliances:${customerId}`)
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const { data } = await supabase
    .from('customer_appliances')
    .select('*')
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })

  return (data ?? []) as CustomerApplianceRow[]
}

export async function getCustomerRepairs(customerId: string): Promise<RepairDetailView[]> {
  'use cache: private'
  cacheTag('customer-repairs', `customer-repairs:${customerId}`)
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const { data } = await supabase
    .from('v_repair_details')
    .select('*')
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })

  return (data ?? []) as RepairDetailView[]
}

export async function getCustomerAppointments(customerId: string): Promise<AppointmentDetailView[]> {
  'use cache: private'
  cacheTag('customer-appointments', `customer-appointments:${customerId}`)
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const { data } = await supabase
    .from('v_appointment_details')
    .select('*')
    .eq('customer_id', customerId)
    .order('scheduled_date', { ascending: true })

  return (data ?? []) as AppointmentDetailView[]
}

export async function getCustomerPayments(customerId: string): Promise<PaymentDetailView[]> {
  'use cache: private'
  cacheTag('customer-payments', `customer-payments:${customerId}`)
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const { data } = await supabase
    .from('v_payment_details')
    .select('*')
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })

  return (data ?? []) as PaymentDetailView[]
}

export async function getUserNotifications(
  userId: string,
  limit = 25
): Promise<NotificationRow[]> {
  'use cache: private'
  cacheTag('notifications', `notifications:${userId}`)
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const { data } = await supabase
    .from('notifications')
    .select('*')
    .eq('recipient_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit)

  return (data ?? []) as NotificationRow[]
}

export async function getCustomerBookingDetail(
  customerId: string,
  ticketId: string
): Promise<{
  repair: RepairDetailView | null
  appointment: AppointmentDetailView | null
  payments: PaymentDetailView[]
}> {
  'use cache: private'
  cacheTag(
    'customer-repairs',
    'customer-appointments',
    'customer-payments',
    `customer-repairs:${customerId}`,
    `customer-appointments:${customerId}`,
    `customer-payments:${customerId}`
  )
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const [repairRes, appointmentRes, paymentsRes] = await Promise.all([
    supabase
      .from('v_repair_details')
      .select('*')
      .eq('ticket_id', ticketId)
      .eq('customer_id', customerId)
      .maybeSingle(),
    supabase
      .from('v_appointment_details')
      .select('*')
      .eq('ticket_id', ticketId)
      .eq('customer_id', customerId)
      .order('scheduled_date', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('v_payment_details')
      .select('*')
      .eq('ticket_id', ticketId)
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false }),
  ])

  return {
    repair: (repairRes.data as RepairDetailView | null) ?? null,
    appointment: (appointmentRes.data as AppointmentDetailView | null) ?? null,
    payments: (paymentsRes.data ?? []) as PaymentDetailView[],
  }
}

// ---------------------------------------------------------------------------
// Technician Portal Queries
// ---------------------------------------------------------------------------

export async function getTechnicianRepairs(techId: string): Promise<RepairDetailView[]> {
  'use cache: private'
  cacheTag('technician-repairs', `technician-repairs:${techId}`)
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const { data } = await supabase
    .from('v_repair_details')
    .select('*')
    .eq('technician_id', techId)
    .order('scheduled_date', { ascending: true })

  return (data ?? []) as RepairDetailView[]
}

export async function getTechnicianAppointments(techId: string): Promise<AppointmentDetailView[]> {
  'use cache: private'
  cacheTag('technician-appointments', `technician-appointments:${techId}`)
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const { data } = await supabase
    .from('v_appointment_details')
    .select('*')
    .eq('technician_id', techId)
    .order('scheduled_date', { ascending: true })

  return (data ?? []) as AppointmentDetailView[]
}

export async function getTechnicianPayments(techId?: string): Promise<PaymentDetailView[]> {
  'use cache: private'
  cacheTag('technician-payments', ...(techId ? [`technician-payments:${techId}`] : []))
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const { data } = await supabase
    .from('v_payment_details')
    .select('*')
    .order('created_at', { ascending: false })

  return (data ?? []) as PaymentDetailView[]
}

export interface AdminDashboardSummary {
  verified_revenue_php: number
  settled_payment_count: number
  active_repairs_count: number
  total_repairs_count: number
  unassigned_repairs_count: number
  active_technicians_count: number
  pending_appliances_count: number
  pending_payments_count: number
  status_counts: Record<string, number>
}

export async function getAdminDashboardSummary(): Promise<AdminDashboardSummary> {
  'use cache: private'
  cacheTag('admin-users', 'admin-appliances', 'admin-repairs', 'admin-payments')
  cacheLife(PORTAL_CACHE)

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('rpc_admin_dashboard_summary')

  if (!error && data && typeof data === 'object') {
    const raw = data as Partial<AdminDashboardSummary>
    return {
      verified_revenue_php: Number(raw.verified_revenue_php ?? 0),
      settled_payment_count: Number(raw.settled_payment_count ?? 0),
      active_repairs_count: Number(raw.active_repairs_count ?? 0),
      total_repairs_count: Number(raw.total_repairs_count ?? 0),
      unassigned_repairs_count: Number(raw.unassigned_repairs_count ?? 0),
      active_technicians_count: Number(raw.active_technicians_count ?? 0),
      pending_appliances_count: Number(raw.pending_appliances_count ?? 0),
      pending_payments_count: Number(raw.pending_payments_count ?? 0),
      status_counts: (raw.status_counts ?? {}) as Record<string, number>,
    }
  }

  // Graceful fallback if migration 005 has not been executed on the connected DB yet
  const [
    totalRepairsRes,
    activeRepairsRes,
    unassignedRepairsRes,
    pendingRes,
    confirmedRes,
    assignedRes,
    inProgressRes,
    awaitingPaymentRes,
    completedRes,
    cancelledRes,
    activeTechsRes,
    pendingAppliancesRes,
    pendingPaymentsRes,
    settledPaymentsRes,
  ] = await Promise.all([
    supabase
      .from('repair')
      .select('ticket_id', { count: 'exact', head: true })
      .neq('status', 'awaiting_deposit'),
    supabase
      .from('repair')
      .select('ticket_id', { count: 'exact', head: true })
      .not('status', 'in', '(awaiting_deposit,completed,cancelled)'),
    supabase
      .from('repair')
      .select('ticket_id', { count: 'exact', head: true })
      .not('status', 'in', '(awaiting_deposit,completed,cancelled)')
      .is('technician_id', null),
    supabase.from('repair').select('ticket_id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('repair').select('ticket_id', { count: 'exact', head: true }).eq('status', 'confirmed'),
    supabase.from('repair').select('ticket_id', { count: 'exact', head: true }).eq('status', 'assigned'),
    supabase.from('repair').select('ticket_id', { count: 'exact', head: true }).eq('status', 'in_progress'),
    supabase.from('repair').select('ticket_id', { count: 'exact', head: true }).eq('status', 'awaiting_payment'),
    supabase.from('repair').select('ticket_id', { count: 'exact', head: true }).eq('status', 'completed'),
    supabase.from('repair').select('ticket_id', { count: 'exact', head: true }).eq('status', 'cancelled'),
    supabase
      .from('users')
      .select('user_id', { count: 'exact', head: true })
      .eq('user_type_id', 'UTP-TECH')
      .eq('is_active', true),
    supabase
      .from('customer_appliances')
      .select('appliance_id', { count: 'exact', head: true })
      .eq('registration_status', 'pending_verification'),
    supabase
      .from('payments')
      .select('payment_id', { count: 'exact', head: true })
      .not('ticket_id', 'is', null)
      .eq('payment_status', 'pending_verification'),
    supabase
      .from('payments')
      .select('amount_php, payment_status, refund_amount_php')
      .not('ticket_id', 'is', null)
      .in('payment_status', ['verified', 'refund_requested', 'refunded']),
  ])

  const settledRows = settledPaymentsRes.data ?? []
  const verifiedRevenue = settledRows.reduce(
    (sum, p) =>
      sum +
      Number(p.amount_php ?? 0) -
      (p.payment_status === 'refunded' ? Number(p.refund_amount_php ?? 0) : 0),
    0
  )

  return {
    verified_revenue_php: Math.max(0, verifiedRevenue),
    settled_payment_count: settledRows.length,
    active_repairs_count: activeRepairsRes.count ?? 0,
    total_repairs_count: totalRepairsRes.count ?? 0,
    unassigned_repairs_count: unassignedRepairsRes.count ?? 0,
    active_technicians_count: activeTechsRes.count ?? 0,
    pending_appliances_count: pendingAppliancesRes.count ?? 0,
    pending_payments_count: pendingPaymentsRes.count ?? 0,
    status_counts: {
      pending: pendingRes.count ?? 0,
      confirmed: confirmedRes.count ?? 0,
      assigned: assignedRes.count ?? 0,
      in_progress: inProgressRes.count ?? 0,
      awaiting_payment: awaitingPaymentRes.count ?? 0,
      completed: completedRes.count ?? 0,
      cancelled: cancelledRes.count ?? 0,
    },
  }
}
