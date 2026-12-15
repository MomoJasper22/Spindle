'use server'

import { createClient } from '@/lib/supabase/server'
import { requireRole } from '@/lib/auth/session'
import { getManilaTodayISO } from '@/lib/formatters'
import {
  buildTechnicianJobItems,
  type TechnicianJobItem,
} from '../lib/technician-jobs'
import type {
  AppointmentDetailView,
  PaymentDetailView,
  RepairDetailView,
} from '@/types/database'

export type TechnicianJobFilterKey =
  | 'active'
  | 'today'
  | 'needs_payment'
  | 'completed'
  | 'collections'

export interface SearchTechnicianJobsParams {
  query?: string
  filters?: TechnicianJobFilterKey[]
  dateFrom?: string
  dateTo?: string
  sortOrder?: 'asc' | 'desc'
  page?: number
  pageSize?: number
}

export interface SearchTechnicianJobsResult {
  jobs: TechnicianJobItem[]
  totalCount: number
  page: number
  pageSize: number
}

const DEFAULT_PAGE_SIZE = 10

const PROCESS_SEQUENCE_RANK: Record<string, number> = {
  pending: 1,
  confirmed: 2,
  assigned: 3,
  in_progress: 4,
  awaiting_payment: 5,
  completed: 6,
  cancelled: 7,
}

function tokenizeSearch(raw?: string | null): string[] {
  const clean = (raw ?? '')
    .trim()
    .replace(/[,()%_*\\"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return []
  return clean.split(' ').filter(Boolean).slice(0, 4)
}

export async function searchTechnicianJobsAction(
  params: SearchTechnicianJobsParams = {}
): Promise<SearchTechnicianJobsResult> {
  const profile = await requireRole('technician')
  const supabase = await createClient()

  const page = Math.max(1, Math.floor(Number(params.page) || 1))
  const pageSize = Math.min(50, Math.max(1, Math.floor(Number(params.pageSize) || DEFAULT_PAGE_SIZE)))
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1
  const sortAsc = params.sortOrder !== 'desc'
  const todayISO = getManilaTodayISO()

  let builder = supabase
    .from('v_repair_details')
    .select('*', { count: 'exact' })
    .eq('technician_id', profile.user_id)

  const filters = params.filters ?? []
  if (filters.length > 0) {
    const clauses: string[] = []
    for (const f of filters) {
      if (f === 'active') {
        clauses.push('status.not.in.(completed,cancelled)')
      } else if (f === 'today') {
        clauses.push(
          `and(status.not.in.(completed,cancelled),scheduled_date.eq.${todayISO},or(appointment_status.is.null,appointment_status.neq.cancelled))`
        )
      } else if (f === 'needs_payment') {
        clauses.push(
          'and(status.not.in.(completed,cancelled),or(status.eq.awaiting_payment,final_cost_php.gt.0))'
        )
      } else if (f === 'completed') {
        clauses.push('status.in.(completed,cancelled)')
      } else if (f === 'collections') {
        clauses.push('payment_count.gt.0')
      }
    }
    if (clauses.length > 0) {
      builder = builder.or(clauses.join(','))
    }
  }

  if (params.dateFrom) {
    builder = builder.gte('scheduled_date', params.dateFrom)
  }
  if (params.dateTo) {
    builder = builder.lte('scheduled_date', params.dateTo)
  }

  for (const token of tokenizeSearch(params.query)) {
    builder = builder.or(
      `ticket_id.ilike.%${token}%,customer_first_name.ilike.%${token}%,customer_last_name.ilike.%${token}%,appliance_name.ilike.%${token}%,appliance_brand.ilike.%${token}%,appliance_category.ilike.%${token}%,appliance_model_number.ilike.%${token}%,customer_address_city.ilike.%${token}%,customer_address_barangay.ilike.%${token}%,service_address.ilike.%${token}%`
    )
  }

  const { data, count } = await builder
    .order('scheduled_date', { ascending: sortAsc })
    .order('created_at', { ascending: sortAsc })
    .range(from, to)

  const repairRows = (data ?? []) as RepairDetailView[]
  const ticketIds = repairRows.map((r) => r.ticket_id)

  let appointments: AppointmentDetailView[] = []
  let payments: PaymentDetailView[] = []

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
    appointments = (aptRes.data ?? []) as AppointmentDetailView[]
    payments = (payRes.data ?? []) as PaymentDetailView[]
  }

  const jobs = buildTechnicianJobItems(repairRows, appointments, payments, todayISO)
  const dir = sortAsc ? 1 : -1
  const sortedJobs = [...jobs].sort((a, b) => {
    const dateDiff = a.visitDate.localeCompare(b.visitDate)
    if (dateDiff !== 0) return dateDiff * dir

    const seqA = PROCESS_SEQUENCE_RANK[a.ticket.status] ?? 99
    const seqB = PROCESS_SEQUENCE_RANK[b.ticket.status] ?? 99
    if (seqA !== seqB) return (seqA - seqB) * dir

    if (a.timeSlotOrder !== b.timeSlotOrder) {
      return (a.timeSlotOrder - b.timeSlotOrder) * dir
    }

    return a.ticket.ticket_id.localeCompare(b.ticket.ticket_id) * dir
  })

  return {
    jobs: sortedJobs,
    totalCount: count ?? 0,
    page,
    pageSize,
  }
}

export async function getTechnicianJobByIdAction(
  ticketId: string
): Promise<TechnicianJobItem | null> {
  const profile = await requireRole('technician')
  const supabase = await createClient()
  const todayISO = getManilaTodayISO()

  const [repairRes, aptRes, payRes] = await Promise.all([
    supabase
      .from('v_repair_details')
      .select('*')
      .eq('ticket_id', ticketId)
      .eq('technician_id', profile.user_id)
      .maybeSingle(),
    supabase
      .from('v_appointment_details')
      .select('*')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false }),
    supabase
      .from('v_payment_details')
      .select('*')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: false }),
  ])

  if (!repairRes.data) return null
  const items = buildTechnicianJobItems(
    [repairRes.data as RepairDetailView],
    (aptRes.data ?? []) as AppointmentDetailView[],
    (payRes.data ?? []) as PaymentDetailView[],
    todayISO
  )
  return items[0] ?? null
}
