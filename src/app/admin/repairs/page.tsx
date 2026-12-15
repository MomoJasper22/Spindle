import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import { REPAIR_STATUSES } from '@/lib/constants'
import { AdminRepairsPanel } from '@/features/admin/components/repairs-panel'
import type { WorkflowViewTab } from '@/features/admin/actions/admin-query-actions'
import { PortalContentSkeleton } from '@/components/shared/page-skeleton'

export const metadata: Metadata = {
  title: 'Repairs & Dispatch',
}

function resolveStatusFilter(status?: string): string {
  if (status && (REPAIR_STATUSES as readonly string[]).includes(status)) {
    return status
  }
  return 'all'
}

function resolveViewTab(view?: string): WorkflowViewTab {
  if (
    view === 'unassigned' ||
    view === 'scheduled' ||
    view === 'in_progress' ||
    view === 'awaiting_payment' ||
    view === 'completed'
  ) {
    return view
  }
  return 'all'
}

async function AdminRepairsContent({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; ticket?: string; view?: string }>
}) {
  const [, params] = await Promise.all([requireAdminFeature('repairs'), searchParams])

  const initialStatusFilter = resolveStatusFilter(params.status)
  const initialView = resolveViewTab(params.view)
  const initialTicketId = params.ticket ?? null

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Repairs &amp; Dispatch
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Create tickets, prioritize urgent repairs, dispatch technicians without double-booking, and track billing.
        </p>
      </div>

      <AdminRepairsPanel
        key={`${initialStatusFilter}:${initialView}:${initialTicketId ?? ''}`}
        initialStatusFilter={initialStatusFilter}
        initialView={initialView}
        initialTicketId={initialTicketId}
      />
    </div>
  )
}

export default function AdminRepairsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; ticket?: string; view?: string }>
}) {
  return (
    <Suspense fallback={<PortalContentSkeleton />}>
      <AdminRepairsContent searchParams={searchParams} />
    </Suspense>
  )
}
