'use server'

import { createClient } from '@/lib/supabase/server'
import { requireAdminFeature, requireRole } from '@/lib/auth/session'
import { hasAdminPermission } from '@/lib/auth/session'
import {
  SERVICE_BRANCH_DETAILS,
  USER_TYPE_IDS,
  getBranchNameById,
  type AdminFeatureKey,
  type RevenueGranularity,
} from '@/lib/constants'
import { normalizeAvatarPosition } from '@/lib/avatar'
import { getManilaTodayISO } from '@/lib/formatters'
import type { ComboboxOption } from '@/components/shared/searchable-combobox'
import type {
  AppointmentDetailView,
  CustomerApplianceRow,
  PaymentDetailView,
  RepairDetailView,
  UserWithRole,
} from '@/types/database'

const USER_PUBLIC_COLUMNS =
  'user_id, auth_user_id, first_name, last_name, middle_name, nickname, email, phone, user_type_id, branch_id, avatar_url, avatar_offset_x, avatar_offset_y, avatar_zoom, certification_no, is_system_admin, address_street, address_barangay, address_city, address_province, address_zip_code, is_onboarded, is_active, created_at, updated_at, user_types(type_name, description), service_branches(branch_name), admin_permissions(permission), technician_specializations(category, status)'

const DEFAULT_PAGE_SIZE = 10

function findMatchingBranchIds(token: string): string[] {
  const lower = token.toLowerCase()
  return SERVICE_BRANCH_DETAILS.filter(
    (b) =>
      b.branch_name.toLowerCase().includes(lower) ||
      b.branch_id.toLowerCase().includes(lower) ||
      b.region.toLowerCase().includes(lower)
  ).map((b) => b.branch_id)
}

function extractBranchName(rel: unknown, branchId: unknown): string | null {
  const branchName = Array.isArray(rel)
    ? (rel[0] as { branch_name?: string | null } | undefined)?.branch_name
    : (rel as { branch_name?: string | null } | null)?.branch_name
  return branchName ?? getBranchNameById(typeof branchId === 'string' ? branchId : null) ?? null
}

function clampPage(page?: number): number {
  return Math.max(1, Math.floor(Number(page) || 1))
}

function clampPageSize(pageSize?: number): number {
  return Math.min(50, Math.max(1, Math.floor(Number(pageSize) || DEFAULT_PAGE_SIZE)))
}

function sanitizeSearch(raw?: string | null): string {
  return (raw ?? '')
    .trim()
    .replace(/[,()%_*\\"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenizeSearch(raw?: string | null): string[] {
  const clean = sanitizeSearch(raw)
  if (!clean) return []
  return clean.split(' ').filter(Boolean).slice(0, 4)
}

function normalizeUserRow(row: Record<string, unknown>): UserWithRole {
  const userTypes = row.user_types
  const permRows = Array.isArray(row.admin_permissions)
    ? (row.admin_permissions as Array<{ permission?: string }>)
        .map((p) => p.permission)
        .filter((p): p is AdminFeatureKey => Boolean(p))
    : []
  const specRows = Array.isArray(row.technician_specializations)
    ? (row.technician_specializations as Array<{ category?: string; status?: string }>)
    : []

  const avatarPosition = normalizeAvatarPosition({
    x: Number(row.avatar_offset_x ?? 50),
    y: Number(row.avatar_offset_y ?? 50),
    zoom: Number(row.avatar_zoom ?? 1),
  })

  return {
    ...(row as unknown as UserWithRole),
    branch_location: extractBranchName(row.service_branches, row.branch_id),
    avatar_position: avatarPosition,
    admin_permissions: permRows.length > 0 ? permRows : null,
    specializations: specRows
      .filter((s) => s.status === 'assigned' && s.category)
      .map((s) => s.category as string),
    proposed_specializations: specRows
      .filter((s) => s.status === 'proposed' && s.category)
      .map((s) => s.category as string),
    is_system_admin: Boolean(row.is_system_admin),
    user_types: Array.isArray(userTypes)
      ? (userTypes[0] ?? null)
      : ((userTypes as UserWithRole['user_types']) ?? null),
  }
}

// ---------------------------------------------------------------------------
// 1. Users Directory (Paginated Search)
// ---------------------------------------------------------------------------

export interface SearchAdminUsersParams {
  query?: string
  roles?: string[]
  page?: number
  pageSize?: number
}

export interface SearchAdminUsersResult {
  rows: UserWithRole[]
  totalCount: number
  page: number
  pageSize: number
}

export async function searchAdminUsersAction(
  params: SearchAdminUsersParams = {}
): Promise<SearchAdminUsersResult> {
  await requireAdminFeature('users')
  const supabase = await createClient()
  const page = clampPage(params.page)
  const pageSize = clampPageSize(params.pageSize)
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  let builder = supabase.from('users').select(USER_PUBLIC_COLUMNS, { count: 'exact' })

  const roles = (params.roles ?? []).filter(
    (r): r is keyof typeof USER_TYPE_IDS => r in USER_TYPE_IDS
  )
  if (roles.length > 0) {
    builder = builder.in(
      'user_type_id',
      roles.map((r) => USER_TYPE_IDS[r])
    )
  }

  for (const token of tokenizeSearch(params.query)) {
    const matchedBranches = findMatchingBranchIds(token)
    const orParts = [
      `user_id.ilike.%${token}%`,
      `first_name.ilike.%${token}%`,
      `last_name.ilike.%${token}%`,
      `email.ilike.%${token}%`,
      `phone.ilike.%${token}%`,
      `address_city.ilike.%${token}%`,
    ]
    if (matchedBranches.length > 0) {
      orParts.push(`branch_id.in.(${matchedBranches.join(',')})`)
    }
    builder = builder.or(orParts.join(','))
  }

  const { data, count } = await builder
    .order('created_at', { ascending: false })
    .range(from, to)

  return {
    rows: (data ?? []).map((row) => normalizeUserRow(row as unknown as Record<string, unknown>)),
    totalCount: count ?? 0,
    page,
    pageSize,
  }
}

// ---------------------------------------------------------------------------
// 2. Appliances Registry (Paginated Search)
// ---------------------------------------------------------------------------

export interface ApplianceOwnerSummary {
  user_id: string
  first_name: string
  last_name: string
  email: string
  branch_location: string | null
}

export interface SearchAdminAppliancesParams {
  query?: string
  categories?: string[]
  statuses?: string[]
  page?: number
  pageSize?: number
}

export interface SearchAdminAppliancesResult {
  rows: CustomerApplianceRow[]
  ownersById: Record<string, ApplianceOwnerSummary>
  totalCount: number
  page: number
  pageSize: number
}

export async function searchAdminAppliancesAction(
  params: SearchAdminAppliancesParams = {}
): Promise<SearchAdminAppliancesResult> {
  await requireAdminFeature('appliances')
  const supabase = await createClient()
  const page = clampPage(params.page)
  const pageSize = clampPageSize(params.pageSize)
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  let builder = supabase.from('customer_appliances').select('*', { count: 'exact' })

  if (params.categories && params.categories.length > 0) {
    builder = builder.in('category', params.categories)
  }
  if (params.statuses && params.statuses.length > 0) {
    builder = builder.in('registration_status', params.statuses)
  }

  const tokens = tokenizeSearch(params.query)
  if (tokens.length > 0) {
    let userLookup = supabase
      .from('users')
      .select('user_id')
      .eq('user_type_id', USER_TYPE_IDS.customer)
      .limit(100)

    for (const token of tokens) {
      userLookup = userLookup.or(
        `first_name.ilike.%${token}%,last_name.ilike.%${token}%,email.ilike.%${token}%,user_id.ilike.%${token}%`
      )
    }

    const { data: matchingCustomers } = await userLookup
    const matchingIds = (matchingCustomers ?? []).map((c) => c.user_id)

    for (const token of tokens) {
      const orParts = [
        `appliance_id.ilike.%${token}%`,
        `appliance_name.ilike.%${token}%`,
        `brand.ilike.%${token}%`,
        `category.ilike.%${token}%`,
        `model_number.ilike.%${token}%`,
        `serial_number.ilike.%${token}%`,
      ]
      if (matchingIds.length > 0) {
        orParts.push(`customer_id.in.(${matchingIds.join(',')})`)
      }
      builder = builder.or(orParts.join(','))
    }
  }

  const { data, count } = await builder
    .order('created_at', { ascending: false })
    .range(from, to)

  const rows = (data ?? []) as CustomerApplianceRow[]
  const customerIds = Array.from(new Set(rows.map((r) => r.customer_id)))
  const ownersById: Record<string, ApplianceOwnerSummary> = {}

  if (customerIds.length > 0) {
    const { data: owners } = await supabase
      .from('users')
      .select('user_id, first_name, last_name, email, branch_id, service_branches(branch_name)')
      .in('user_id', customerIds)

    for (const owner of owners ?? []) {
      const o = owner as Record<string, unknown>
      ownersById[String(o.user_id)] = {
        user_id: String(o.user_id),
        first_name: String(o.first_name ?? ''),
        last_name: String(o.last_name ?? ''),
        email: String(o.email ?? ''),
        branch_location: extractBranchName(o.service_branches, o.branch_id),
      }
    }
  }

  return {
    rows,
    ownersById,
    totalCount: count ?? 0,
    page,
    pageSize,
  }
}

// ---------------------------------------------------------------------------
// 3. Technician Roster (Paginated Search + Single-Tech Productivity)
// ---------------------------------------------------------------------------

export interface TechnicianRosterStats {
  activeCount: number
  todayCount: number
  completedCount: number
}

export interface SearchAdminTechniciansParams {
  query?: string
  specializations?: string[]
  page?: number
  pageSize?: number
}

export interface SearchAdminTechniciansResult {
  rows: UserWithRole[]
  statsByTechId: Record<string, TechnicianRosterStats>
  totalCount: number
  page: number
  pageSize: number
}

export async function searchAdminTechniciansAction(
  params: SearchAdminTechniciansParams = {}
): Promise<SearchAdminTechniciansResult> {
  await requireAdminFeature('technicians')
  const supabase = await createClient()
  const page = clampPage(params.page)
  const pageSize = clampPageSize(params.pageSize)
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  let builder = supabase
    .from('users')
    .select(USER_PUBLIC_COLUMNS, { count: 'exact' })
    .eq('user_type_id', USER_TYPE_IDS.technician)

  if (params.specializations && params.specializations.length > 0) {
    const { data: specMatches } = await supabase
      .from('technician_specializations')
      .select('technician_id')
      .eq('status', 'assigned')
      .in('category', params.specializations)

    const matchingTechIds = Array.from(
      new Set((specMatches ?? []).map((s) => s.technician_id as string).filter(Boolean))
    )
    if (matchingTechIds.length === 0) {
      return { rows: [], statsByTechId: {}, totalCount: 0, page, pageSize }
    }
    builder = builder.in('user_id', matchingTechIds)
  }

  for (const token of tokenizeSearch(params.query)) {
    const matchedBranches = findMatchingBranchIds(token)
    const orParts = [
      `user_id.ilike.%${token}%`,
      `first_name.ilike.%${token}%`,
      `last_name.ilike.%${token}%`,
      `nickname.ilike.%${token}%`,
      `certification_no.ilike.%${token}%`,
    ]
    if (matchedBranches.length > 0) {
      orParts.push(`branch_id.in.(${matchedBranches.join(',')})`)
    }
    builder = builder.or(orParts.join(','))
  }

  const { data, count } = await builder
    .order('first_name', { ascending: true })
    .range(from, to)

  const rows = (data ?? []).map((row) => normalizeUserRow(row as unknown as Record<string, unknown>))
  const statsByTechId: Record<string, TechnicianRosterStats> = {}
  const techIds = rows.map((r) => r.user_id)

  if (techIds.length > 0) {
    const todayISO = getManilaTodayISO()
    for (const id of techIds) {
      statsByTechId[id] = { activeCount: 0, todayCount: 0, completedCount: 0 }
    }

    const { data: techRepairs } = await supabase
      .from('repair')
      .select('technician_id, status, scheduled_date')
      .in('technician_id', techIds)
      .neq('status', 'cancelled')

    for (const r of techRepairs ?? []) {
      const tid = r.technician_id
      if (!tid || !statsByTechId[tid]) continue
      if (r.status === 'completed') {
        statsByTechId[tid].completedCount += 1
      } else {
        statsByTechId[tid].activeCount += 1
        if (r.scheduled_date === todayISO) {
          statsByTechId[tid].todayCount += 1
        }
      }
    }
  }

  return {
    rows,
    statsByTechId,
    totalCount: count ?? 0,
    page,
    pageSize,
  }
}

export async function getTechnicianProductivityAction(technicianId: string): Promise<{
  repairs: RepairDetailView[]
  appointments: AppointmentDetailView[]
  payments: PaymentDetailView[]
}> {
  await requireAdminFeature('technicians')
  const supabase = await createClient()

  const [repairsRes, appointmentsRes, receivedPaymentsRes] = await Promise.all([
    supabase
      .from('v_repair_details')
      .select('*')
      .eq('technician_id', technicianId)
      .order('scheduled_date', { ascending: false })
      .limit(200),
    supabase
      .from('v_appointment_details')
      .select('*')
      .eq('technician_id', technicianId)
      .order('scheduled_date', { ascending: false })
      .limit(200),
    supabase
      .from('v_payment_details')
      .select('*')
      .eq('received_by', technicianId)
      .neq('payment_status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(200),
  ])

  const repairs = (repairsRes.data ?? []) as RepairDetailView[]
  const appointments = (appointmentsRes.data ?? []) as AppointmentDetailView[]
  const ticketIds = repairs.map((r) => r.ticket_id)

  let ticketPayments: PaymentDetailView[] = []
  if (ticketIds.length > 0) {
    const { data } = await supabase
      .from('v_payment_details')
      .select('*')
      .in('ticket_id', ticketIds)
      .neq('payment_status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(200)
    ticketPayments = (data ?? []) as PaymentDetailView[]
  }

  const paymentMap = new Map<string, PaymentDetailView>()
  for (const p of [...((receivedPaymentsRes.data ?? []) as PaymentDetailView[]), ...ticketPayments]) {
    paymentMap.set(p.payment_id, p)
  }

  return {
    repairs,
    appointments,
    payments: Array.from(paymentMap.values()),
  }
}

// ---------------------------------------------------------------------------
// 4. Repairs & Dispatch (Paginated Search + Drawer Context)
// ---------------------------------------------------------------------------

export type WorkflowViewTab =
  | 'all'
  | 'unassigned'
  | 'scheduled'
  | 'in_progress'
  | 'awaiting_payment'
  | 'completed'

export interface SearchAdminRepairsParams {
  query?: string
  view?: WorkflowViewTab
  statuses?: string[]
  priorities?: string[]
  sources?: string[]
  branches?: string[]
  dateFrom?: string
  dateTo?: string
  ticketId?: string
  page?: number
  pageSize?: number
}

export interface SearchAdminRepairsResult {
  rows: RepairDetailView[]
  appointmentsByTicket: Record<string, AppointmentDetailView>
  paymentsByTicket: Record<string, PaymentDetailView[]>
  totalCount: number
  page: number
  pageSize: number
}

export async function searchAdminRepairsAction(
  params: SearchAdminRepairsParams = {}
): Promise<SearchAdminRepairsResult> {
  await requireAdminFeature('repairs')
  const supabase = await createClient()
  const page = clampPage(params.page)
  const pageSize = clampPageSize(params.pageSize)
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  let builder = supabase.from('v_repair_details').select('*', { count: 'exact' })

  if (params.ticketId) {
    builder = builder.eq('ticket_id', params.ticketId)
  }

  switch (params.view) {
    case 'unassigned':
      builder = builder.not('status', 'in', '(completed,cancelled)').is('technician_id', null)
      break
    case 'scheduled':
      builder = builder.in('status', ['pending', 'confirmed', 'assigned']).not('technician_id', 'is', null)
      break
    case 'in_progress':
      builder = builder.eq('status', 'in_progress')
      break
    case 'awaiting_payment':
      builder = builder.eq('status', 'awaiting_payment')
      break
    case 'completed':
      builder = builder.in('status', ['completed', 'cancelled'])
      break
    default:
      break
  }

  if (params.statuses && params.statuses.length > 0) {
    builder = builder.in('status', params.statuses)
  }
  if (params.priorities && params.priorities.length > 0) {
    builder = builder.in('priority', params.priorities)
  }
  if (params.sources && params.sources.length > 0) {
    builder = builder.in('ticket_source', params.sources)
  }
  if (params.branches && params.branches.length > 0) {
    const branchList = params.branches.map((b) => `"${b.replace(/"/g, '')}"`).join(',')
    builder = builder.or(`customer_branch.in.(${branchList}),technician_branch.in.(${branchList})`)
  }
  if (params.dateFrom) {
    builder = builder.gte('scheduled_date', params.dateFrom)
  }
  if (params.dateTo) {
    builder = builder.lte('scheduled_date', params.dateTo)
  }

  for (const token of tokenizeSearch(params.query)) {
    builder = builder.or(
      `ticket_id.ilike.%${token}%,customer_first_name.ilike.%${token}%,customer_last_name.ilike.%${token}%,appliance_name.ilike.%${token}%,appliance_brand.ilike.%${token}%,appliance_category.ilike.%${token}%,appliance_model_number.ilike.%${token}%,technician_first_name.ilike.%${token}%,technician_last_name.ilike.%${token}%,customer_branch.ilike.%${token}%,issue_description.ilike.%${token}%`
    )
  }

  const { data, count } = await builder
    .order('scheduled_date', { ascending: false })
    .order('created_at', { ascending: false })
    .range(from, to)

  const rows = (data ?? []) as RepairDetailView[]
  const ticketIds = rows.map((r) => r.ticket_id)
  const appointmentsByTicket: Record<string, AppointmentDetailView> = {}
  const paymentsByTicket: Record<string, PaymentDetailView[]> = {}

  if (ticketIds.length > 0) {
    const [aptRes, payRes] = await Promise.all([
      supabase
        .from('v_appointment_details')
        .select('*')
        .in('ticket_id', ticketIds)
        .order('created_at', { ascending: false }),
      supabase
        .from('v_payment_details')
        .select('*')
        .in('ticket_id', ticketIds)
        .order('created_at', { ascending: false }),
    ])

    for (const apt of (aptRes.data ?? []) as AppointmentDetailView[]) {
      const existing = appointmentsByTicket[apt.ticket_id]
      if (!existing || (existing.appointment_status === 'cancelled' && apt.appointment_status !== 'cancelled')) {
        appointmentsByTicket[apt.ticket_id] = apt
      }
    }

    for (const pay of (payRes.data ?? []) as PaymentDetailView[]) {
      if (!pay.ticket_id) continue
      if (!paymentsByTicket[pay.ticket_id]) {
        paymentsByTicket[pay.ticket_id] = []
      }
      paymentsByTicket[pay.ticket_id].push(pay)
    }
  }

  return {
    rows,
    appointmentsByTicket,
    paymentsByTicket,
    totalCount: count ?? 0,
    page,
    pageSize,
  }
}

export async function getTicketDispatchContextAction(ticketId: string): Promise<{
  ticket: RepairDetailView | null
  appointment: AppointmentDetailView | null
  payments: PaymentDetailView[]
  bookedSlots: Array<{ technician_id: string; time_slot: string; ticket_id: string }>
}> {
  await requireAdminFeature('repairs')
  const supabase = await createClient()

  const [ticketRes, aptRes, payRes] = await Promise.all([
    supabase.from('v_repair_details').select('*').eq('ticket_id', ticketId).maybeSingle(),
    supabase
      .from('v_appointment_details')
      .select('*')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false })
      .limit(5),
    supabase
      .from('v_payment_details')
      .select('*')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false }),
  ])

  const ticket = (ticketRes.data as RepairDetailView | null) ?? null
  const aptList = (aptRes.data ?? []) as AppointmentDetailView[]
  const appointment =
    aptList.find((a) => a.appointment_status !== 'cancelled') ?? aptList[0] ?? null
  const targetDate = appointment?.scheduled_date ?? ticket?.scheduled_date ?? null

  const bookedSlots = targetDate ? await getBookedSlotsForDateAction(targetDate) : []

  return {
    ticket,
    appointment,
    payments: (payRes.data ?? []) as PaymentDetailView[],
    bookedSlots,
  }
}

export async function getBookedSlotsForDateAction(
  scheduledDate: string
): Promise<Array<{ technician_id: string; time_slot: string; ticket_id: string }>> {
  const adminProfile = await requireRole('admin')
  if (
    !hasAdminPermission(adminProfile, 'repairs') &&
    !hasAdminPermission(adminProfile, 'technicians')
  ) {
    throw new Error('Unauthorized')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) return []

  const supabase = await createClient()
  const { data } = await supabase
    .from('v_appointment_details')
    .select('technician_id, time_slot, ticket_id')
    .eq('scheduled_date', scheduledDate)
    .neq('repair_status', 'awaiting_deposit')
    .neq('appointment_status', 'cancelled')
    .not('technician_id', 'is', null)

  return (data ?? []).filter(
    (row): row is { technician_id: string; time_slot: string; ticket_id: string } =>
      Boolean(row.technician_id)
  )
}

// ---------------------------------------------------------------------------
// 5. Payments Ledger (Paginated Search + Single-Select Filters)
// ---------------------------------------------------------------------------

export type LedgerSort = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc'

export interface SearchAdminPaymentsParams {
  query?: string
  status?: string
  sortBy?: LedgerSort
  dateFrom?: string
  dateTo?: string
  page?: number
  pageSize?: number
}

export interface SearchAdminPaymentsResult {
  rows: PaymentDetailView[]
  repairsByTicketId: Record<string, RepairDetailView>
  totalCount: number
  page: number
  pageSize: number
}

export async function searchAdminPaymentsAction(
  params: SearchAdminPaymentsParams = {}
): Promise<SearchAdminPaymentsResult> {
  await requireAdminFeature('payments')
  const supabase = await createClient()
  const page = clampPage(params.page)
  const pageSize = clampPageSize(params.pageSize)
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  let builder = supabase.from('v_payment_details').select('*', { count: 'exact' })

  if (params.status && params.status !== 'all') {
    builder = builder.eq('payment_status', params.status)
  }
  if (params.dateFrom) {
    builder = builder.gte('payment_date', params.dateFrom)
  }
  if (params.dateTo) {
    builder = builder.lte('payment_date', params.dateTo)
  }

  for (const token of tokenizeSearch(params.query)) {
    builder = builder.or(
      `payment_id.ilike.%${token}%,ticket_id.ilike.%${token}%,customer_first_name.ilike.%${token}%,customer_last_name.ilike.%${token}%,reference_no.ilike.%${token}%,payment_method.ilike.%${token}%,appliance_name.ilike.%${token}%,appliance_brand.ilike.%${token}%`
    )
  }

  switch (params.sortBy) {
    case 'date_asc':
      builder = builder.order('payment_date', { ascending: true }).order('created_at', { ascending: true })
      break
    case 'amount_desc':
      builder = builder.order('amount_php', { ascending: false }).order('created_at', { ascending: false })
      break
    case 'amount_asc':
      builder = builder.order('amount_php', { ascending: true }).order('created_at', { ascending: false })
      break
    case 'date_desc':
    default:
      builder = builder.order('payment_date', { ascending: false }).order('created_at', { ascending: false })
      break
  }

  const { data, count } = await builder.range(from, to)
  const rows = (data ?? []) as PaymentDetailView[]
  const ticketIds = Array.from(
    new Set(rows.map((r) => r.ticket_id).filter((id): id is string => Boolean(id)))
  )
  const repairsByTicketId: Record<string, RepairDetailView> = {}

  if (ticketIds.length > 0) {
    const { data: repairs } = await supabase
      .from('v_repair_details')
      .select('*')
      .in('ticket_id', ticketIds)

    for (const r of (repairs ?? []) as RepairDetailView[]) {
      repairsByTicketId[r.ticket_id] = r
    }
  }

  return {
    rows,
    repairsByTicketId,
    totalCount: count ?? 0,
    page,
    pageSize,
  }
}

// ---------------------------------------------------------------------------
// 6. Revenue Analytics (Period x Payment Channel x Service Type)
// ---------------------------------------------------------------------------

export type RevenueSortColumn =
  | 'period'
  | 'payment_method'
  | 'service_type'
  | 'tx_count'
  | 'gross_php'
  | 'service_fee_php'
  | 'refunded_php'
  | 'net_php'

export interface RevenueKpiSummary {
  gross_collected_php: number
  non_refundable_service_fees_php: number
  refunded_php: number
  pending_verification_php: number
  net_revenue_php: number
  settled_count: number
  refunded_count: number
  pending_count: number
}

export interface RevenueBreakdownRow {
  period_key: string
  payment_method: string
  service_type: string
  tx_count: number
  verified_count: number
  refund_count: number
  pending_count: number
  gross_php: number
  service_fee_php: number
  refunded_php: number
  pending_php: number
  net_php: number
}

export interface GenerateAdminRevenueParams {
  dateFrom?: string
  dateTo?: string
  granularity?: RevenueGranularity
  paymentMethods?: string[]
  serviceTypes?: string[]
  sortBy?: RevenueSortColumn
  sortDir?: 'asc' | 'desc'
  page?: number
  pageSize?: number
}

export interface GenerateAdminRevenueResult {
  kpis: RevenueKpiSummary
  rows: RevenueBreakdownRow[]
  totalCount: number
  page: number
  pageSize: number
}

const EMPTY_REVENUE_KPIS: RevenueKpiSummary = {
  gross_collected_php: 0,
  non_refundable_service_fees_php: 0,
  refunded_php: 0,
  pending_verification_php: 0,
  net_revenue_php: 0,
  settled_count: 0,
  refunded_count: 0,
  pending_count: 0,
}

function getBucketKeyTS(paymentDate: string, granularity: RevenueGranularity): string {
  const iso = paymentDate.slice(0, 10)
  if (granularity === 'days') return iso
  if (granularity === 'months') return iso.slice(0, 7)
  if (granularity === 'years') return iso.slice(0, 4)

  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1))
  const dayOfWeek = dt.getUTCDay()
  const diffToMonday = (dayOfWeek + 6) % 7
  dt.setUTCDate(dt.getUTCDate() - diffToMonday)
  return dt.toISOString().slice(0, 10)
}

export async function generateAdminRevenueAction(
  params: GenerateAdminRevenueParams = {}
): Promise<GenerateAdminRevenueResult> {
  await requireAdminFeature('revenue')
  const page = clampPage(params.page)
  const pageSize = clampPageSize(params.pageSize)
  const dateFrom = params.dateFrom?.trim() || null
  const dateTo = params.dateTo?.trim() || null
  const granularity: RevenueGranularity = params.granularity ?? 'months'
  const sortBy: RevenueSortColumn = params.sortBy ?? 'period'
  const sortDir: 'asc' | 'desc' = params.sortDir === 'asc' ? 'asc' : 'desc'

  if (!dateFrom && !dateTo) {
    return { kpis: EMPTY_REVENUE_KPIS, rows: [], totalCount: 0, page, pageSize }
  }

  const supabase = await createClient()
  const paymentMethods =
    params.paymentMethods && params.paymentMethods.length > 0 ? params.paymentMethods : null
  const serviceTypes =
    params.serviceTypes && params.serviceTypes.length > 0 ? params.serviceTypes : null

  const { data, error } = await supabase.rpc('rpc_admin_revenue_breakdown', {
    p_date_from: dateFrom,
    p_date_to: dateTo,
    p_granularity: granularity,
    p_payment_methods: paymentMethods,
    p_service_types: serviceTypes,
    p_sort_by: sortBy,
    p_sort_dir: sortDir,
    p_page: page,
    p_page_size: pageSize,
  })

  if (!error && data && typeof data === 'object') {
    const raw = data as {
      kpis?: Partial<RevenueKpiSummary>
      total_count?: number
      rows?: RevenueBreakdownRow[]
    }
    return {
      kpis: {
        gross_collected_php: Number(raw.kpis?.gross_collected_php ?? 0),
        non_refundable_service_fees_php: Number(raw.kpis?.non_refundable_service_fees_php ?? 0),
        refunded_php: Number(raw.kpis?.refunded_php ?? 0),
        pending_verification_php: Number(raw.kpis?.pending_verification_php ?? 0),
        net_revenue_php: Number(raw.kpis?.net_revenue_php ?? 0),
        settled_count: Number(raw.kpis?.settled_count ?? 0),
        refunded_count: Number(raw.kpis?.refunded_count ?? 0),
        pending_count: Number(raw.kpis?.pending_count ?? 0),
      },
      rows: Array.isArray(raw.rows) ? raw.rows.map((r) => ({
        ...r,
        tx_count: Number(r.tx_count ?? 0),
        verified_count: Number(r.verified_count ?? 0),
        refund_count: Number(r.refund_count ?? 0),
        pending_count: Number(r.pending_count ?? 0),
        gross_php: Number(r.gross_php ?? 0),
        service_fee_php: Number(r.service_fee_php ?? 0),
        refunded_php: Number(r.refunded_php ?? 0),
        pending_php: Number(r.pending_php ?? 0),
        net_php: Number(r.net_php ?? 0),
      })) : [],
      totalCount: Number(raw.total_count ?? 0),
      page,
      pageSize,
    }
  }

  // Fallback if migration 005 RPC is not yet installed on connected Supabase instance
  let fallbackQuery = supabase
    .from('v_payment_details')
    .select('*')
    .neq('payment_status', 'cancelled')

  if (dateFrom) fallbackQuery = fallbackQuery.gte('payment_date', dateFrom)
  if (dateTo) fallbackQuery = fallbackQuery.lte('payment_date', dateTo)
  if (paymentMethods) fallbackQuery = fallbackQuery.in('payment_method', paymentMethods)
  if (serviceTypes) fallbackQuery = fallbackQuery.in('service_type', serviceTypes)

  const { data: rawRows } = await fallbackQuery
  const scoped = (rawRows ?? []) as PaymentDetailView[]
  const sortedForFee = [...scoped].sort((a, b) => {
    const aSettled = a.payment_status === 'verified' || a.payment_status === 'refund_requested' || a.payment_status === 'refunded'
    const bSettled = b.payment_status === 'verified' || b.payment_status === 'refund_requested' || b.payment_status === 'refunded'
    if (aSettled !== bSettled) return aSettled ? -1 : 1
    if ((a.installment_no ?? 0) !== (b.installment_no ?? 0)) {
      return (a.installment_no ?? 0) - (b.installment_no ?? 0)
    }
    return a.created_at.localeCompare(b.created_at)
  })

  const seenTicketsForFee = new Set<string>()
  const ticketFeeMap = new Map<string, { settledSum: number; feeCap: number }>()
  const grouped = new Map<string, RevenueBreakdownRow>()

  let grossCollected = 0
  let refundedTotal = 0
  let pendingVerificationTotal = 0
  let settledCount = 0
  let refundedCount = 0
  let pendingCount = 0

  for (const p of sortedForFee) {
    const method = p.payment_method || 'Online'
    const service = p.service_type || 'repair'
    const periodKey = getBucketKeyTS(p.payment_date, granularity)
    const groupKey = `${periodKey}::${method}::${service}`
    const row = grouped.get(groupKey) ?? {
      period_key: periodKey,
      payment_method: method,
      service_type: service,
      tx_count: 0,
      verified_count: 0,
      refund_count: 0,
      pending_count: 0,
      gross_php: 0,
      service_fee_php: 0,
      refunded_php: 0,
      pending_php: 0,
      net_php: 0,
    }

    row.tx_count += 1
    const amt = Number(p.amount_php ?? 0)
    const refAmt = Number(p.refund_amount_php ?? 0)
    const feeAmt = Number(p.service_fee_php ?? 0)
    const isSettled =
      p.payment_status === 'verified' ||
      p.payment_status === 'refund_requested' ||
      p.payment_status === 'refunded'

    if (isSettled) {
      grossCollected += amt
      settledCount += 1
      row.gross_php += amt
      row.verified_count += 1
      if (p.ticket_id) {
        const tf = ticketFeeMap.get(p.ticket_id) ?? { settledSum: 0, feeCap: feeAmt }
        tf.settledSum += amt
        tf.feeCap = Math.max(tf.feeCap, feeAmt)
        ticketFeeMap.set(p.ticket_id, tf)
        if (!seenTicketsForFee.has(p.ticket_id)) {
          seenTicketsForFee.add(p.ticket_id)
          row.service_fee_php += Math.min(amt, feeAmt)
        }
      }
      if (p.payment_status === 'refunded') {
        refundedTotal += refAmt
        refundedCount += 1
        row.refunded_php += refAmt
        row.refund_count += 1
      }
    } else if (p.payment_status === 'pending_verification') {
      pendingVerificationTotal += amt
      pendingCount += 1
      row.pending_php += amt
      row.pending_count += 1
    }

    row.net_php = Math.max(0, row.gross_php - row.refunded_php)
    grouped.set(groupKey, row)
  }

  let nonRefundableFees = 0
  for (const tf of ticketFeeMap.values()) {
    nonRefundableFees += Math.min(tf.settledSum, tf.feeCap)
  }

  const allRows = Array.from(grouped.values()).sort((a, b) => {
    const dir = sortDir === 'asc' ? 1 : -1
    let cmp = 0
    if (sortBy === 'period') cmp = a.period_key.localeCompare(b.period_key)
    else if (sortBy === 'payment_method') cmp = a.payment_method.localeCompare(b.payment_method)
    else if (sortBy === 'service_type') cmp = a.service_type.localeCompare(b.service_type)
    else if (sortBy === 'tx_count') cmp = a.tx_count - b.tx_count
    else if (sortBy === 'gross_php') cmp = a.gross_php - b.gross_php
    else if (sortBy === 'service_fee_php') cmp = a.service_fee_php - b.service_fee_php
    else if (sortBy === 'refunded_php') cmp = a.refunded_php - b.refunded_php
    else cmp = a.net_php - b.net_php

    if (cmp !== 0) return cmp * dir
    return b.period_key.localeCompare(a.period_key) || b.net_php - a.net_php
  })

  const start = (page - 1) * pageSize
  return {
    kpis: {
      gross_collected_php: grossCollected,
      non_refundable_service_fees_php: nonRefundableFees,
      refunded_php: refundedTotal,
      pending_verification_php: pendingVerificationTotal,
      net_revenue_php: Math.max(0, grossCollected - refundedTotal),
      settled_count: settledCount,
      refunded_count: refundedCount,
      pending_count: pendingCount,
    },
    rows: allRows.slice(start, start + pageSize),
    totalCount: allRows.length,
    page,
    pageSize,
  }
}

// ---------------------------------------------------------------------------
// 7. Lightweight On-Demand Combobox Lookups (Capped at 25 Results)
// ---------------------------------------------------------------------------

export async function lookupCustomersAction(query = ''): Promise<ComboboxOption[]> {
  const adminProfile = await requireRole('admin')
  if (
    !hasAdminPermission(adminProfile, 'repairs') &&
    !hasAdminPermission(adminProfile, 'appliances')
  ) {
    throw new Error('Unauthorized')
  }

  const supabase = await createClient()
  let builder = supabase
    .from('users')
    .select(
      'user_id, first_name, last_name, email, phone, branch_id, service_branches(branch_name), address_street, address_barangay, address_city, address_province, address_zip_code'
    )
    .eq('user_type_id', USER_TYPE_IDS.customer)
    .eq('is_active', true)
    .limit(25)

  for (const token of tokenizeSearch(query)) {
    builder = builder.or(
      `user_id.ilike.%${token}%,first_name.ilike.%${token}%,last_name.ilike.%${token}%,email.ilike.%${token}%,phone.ilike.%${token}%`
    )
  }

  const { data } = await builder.order('created_at', { ascending: false })
  return (data ?? []).map((u) => {
    const row = u as Record<string, unknown>
    const branchLocation = extractBranchName(row.service_branches, row.branch_id)
    return {
      value: u.user_id,
      label: `${u.first_name} ${u.last_name}`.trim(),
      sublabel: `${u.user_id} · ${u.email}${u.phone ? ` · ${u.phone}` : ''}`,
      keywords: [branchLocation ?? '', u.address_city ?? '', u.address_street ?? ''].join(' '),
    }
  })
}

export interface CustomerLookupDetails {
  user_id: string
  address: string
}

export async function getCustomerDefaultAddressAction(customerId: string): Promise<string> {
  await requireAdminFeature('repairs')
  const supabase = await createClient()
  const { data } = await supabase
    .from('users')
    .select('address_street, address_barangay, address_city, address_province, address_zip_code')
    .eq('user_id', customerId)
    .maybeSingle()

  if (!data) return ''
  return [
    data.address_street,
    data.address_barangay ? `Brgy. ${data.address_barangay}` : '',
    data.address_city,
    data.address_province,
    data.address_zip_code,
  ]
    .filter(Boolean)
    .join(', ')
}

export async function lookupCustomerAppliancesAction(
  customerId: string
): Promise<CustomerApplianceRow[]> {
  await requireAdminFeature('repairs')
  if (!customerId) return []

  const supabase = await createClient()
  const { data } = await supabase
    .from('customer_appliances')
    .select('*')
    .eq('customer_id', customerId)
    .neq('registration_status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(50)

  return (data ?? []) as CustomerApplianceRow[]
}

export async function lookupActiveTechniciansAction(query = ''): Promise<UserWithRole[]> {
  const adminProfile = await requireRole('admin')
  if (
    !hasAdminPermission(adminProfile, 'repairs') &&
    !hasAdminPermission(adminProfile, 'technicians')
  ) {
    throw new Error('Unauthorized')
  }

  const supabase = await createClient()
  let builder = supabase
    .from('users')
    .select(USER_PUBLIC_COLUMNS)
    .eq('user_type_id', USER_TYPE_IDS.technician)
    .eq('is_active', true)
    .limit(30)

  for (const token of tokenizeSearch(query)) {
    const matchedBranches = findMatchingBranchIds(token)
    const orParts = [
      `user_id.ilike.%${token}%`,
      `first_name.ilike.%${token}%`,
      `last_name.ilike.%${token}%`,
      `nickname.ilike.%${token}%`,
    ]
    if (matchedBranches.length > 0) {
      orParts.push(`branch_id.in.(${matchedBranches.join(',')})`)
    }
    builder = builder.or(orParts.join(','))
  }

  const { data } = await builder.order('first_name', { ascending: true })
  return (data ?? []).map((row) => normalizeUserRow(row as unknown as Record<string, unknown>))
}

export async function lookupAssignableRepairsAction(query = ''): Promise<RepairDetailView[]> {
  await requireAdminFeature('technicians')
  const supabase = await createClient()

  let builder = supabase
    .from('v_repair_details')
    .select('*')
    .not('status', 'in', '(completed,cancelled)')
    .limit(25)

  for (const token of tokenizeSearch(query)) {
    builder = builder.or(
      `ticket_id.ilike.%${token}%,customer_first_name.ilike.%${token}%,customer_last_name.ilike.%${token}%,appliance_name.ilike.%${token}%,appliance_brand.ilike.%${token}%`
    )
  }

  const { data } = await builder.order('scheduled_date', { ascending: true })
  return (data ?? []) as RepairDetailView[]
}

export async function lookupRepairsForPaymentAction(query = ''): Promise<RepairDetailView[]> {
  await requireAdminFeature('payments')
  const supabase = await createClient()

  let builder = supabase
    .from('v_repair_details')
    .select('*')
    .neq('status', 'cancelled')
    .limit(25)

  for (const token of tokenizeSearch(query)) {
    builder = builder.or(
      `ticket_id.ilike.%${token}%,customer_first_name.ilike.%${token}%,customer_last_name.ilike.%${token}%,appliance_name.ilike.%${token}%,appliance_brand.ilike.%${token}%`
    )
  }

  const { data } = await builder.order('created_at', { ascending: false })
  return (data ?? []) as RepairDetailView[]
}
