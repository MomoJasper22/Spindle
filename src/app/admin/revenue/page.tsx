import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import { AdminRevenuePanel } from '@/features/admin/components/revenue-panel'
import { PortalContentSkeleton } from '@/components/shared/page-skeleton'

export const metadata: Metadata = {
  title: 'Revenue Analytics',
}

async function AdminRevenueContent() {
  await requireAdminFeature('revenue')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Revenue Analytics
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Generate period, payment channel, and service type revenue breakdowns by date range.
        </p>
      </div>

      <AdminRevenuePanel />
    </div>
  )
}

export default function AdminRevenuePage() {
  return (
    <Suspense fallback={<PortalContentSkeleton />}>
      <AdminRevenueContent />
    </Suspense>
  )
}
