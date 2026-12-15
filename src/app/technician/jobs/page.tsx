import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireRole } from '@/lib/auth/session'
import type { TechnicianJobFilterKey } from '@/features/technician/actions/technician-query-actions'
import { TechnicianJobsView } from '@/features/technician/components/technician-jobs-view'
import { PortalContentSkeleton } from '@/components/shared/page-skeleton'

export const metadata: Metadata = {
  title: 'My Jobs',
}

const VALID_FILTERS: ReadonlySet<TechnicianJobFilterKey> = new Set([
  'active',
  'today',
  'needs_payment',
  'completed',
  'collections',
])

function resolveFilters(rawFilter?: string, legacyTab?: string): TechnicianJobFilterKey[] {
  const source = rawFilter ?? legacyTab
  if (!source) return ['active']
  const parsed = source
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is TechnicianJobFilterKey => VALID_FILTERS.has(s as TechnicianJobFilterKey))
  return parsed.length > 0 ? Array.from(new Set(parsed)) : ['active']
}

async function TechnicianJobsContent({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string
    tab?: string
    ticket?: string
    payment_success?: string
    payment_cancelled?: string
    payment_pending?: string
    payment_error?: string
  }>
}) {
  const [, params] = await Promise.all([requireRole('technician'), searchParams])

  const initialFilters = resolveFilters(params.filter, params.tab)
  const initialNotice =
    params.payment_success === '1'
      ? {
          type: 'success' as const,
          message: `PayMongo payment verified${params.ticket ? ` for ticket ${params.ticket}` : ''}.`,
        }
      : params.payment_cancelled === '1'
        ? {
            type: 'error' as const,
            message: 'PayMongo checkout was cancelled. No charge was applied.',
          }
        : params.payment_pending === '1'
          ? {
              type: 'error' as const,
              message: 'PayMongo has not confirmed this payment yet. Verify status inside the job drawer.',
            }
          : params.payment_error
            ? {
                type: 'error' as const,
                message: 'Could not verify PayMongo payment callback. Please verify inside the job drawer.',
              }
            : null

  const initialDrawerSection =
    params.payment_success || params.payment_cancelled || params.payment_pending
      ? 'collect'
      : 'work'

  return (
    <TechnicianJobsView
      key={`${initialFilters.join(',')}:${params.ticket ?? ''}:${params.payment_success ?? ''}:${params.payment_cancelled ?? ''}`}
      initialFilters={initialFilters}
      initialTicketId={params.ticket ?? null}
      initialDrawerSection={initialDrawerSection}
      initialNotice={initialNotice}
    />
  )
}

export default function TechnicianJobsPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string
    tab?: string
    ticket?: string
    payment_success?: string
    payment_cancelled?: string
    payment_pending?: string
    payment_error?: string
  }>
}) {
  return (
    <Suspense fallback={<PortalContentSkeleton />}>
      <TechnicianJobsContent searchParams={searchParams} />
    </Suspense>
  )
}
