import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import { REGISTRATION_STATUSES } from '@/lib/constants'
import { AdminAppliancesPanel } from '@/features/admin/components/appliances-panel'
import { PortalContentSkeleton } from '@/components/shared/page-skeleton'

export const metadata: Metadata = {
  title: 'Appliances Registry',
}

async function AdminAppliancesContent({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  const [, params] = await Promise.all([requireAdminFeature('appliances'), searchParams])
  const initialStatus =
    params.status && (REGISTRATION_STATUSES as readonly string[]).includes(params.status)
      ? params.status
      : undefined

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Appliances Registry
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Verify customer-registered units, review serial numbers, and manage unit records.
        </p>
      </div>

      <AdminAppliancesPanel key={initialStatus ?? 'default'} initialStatus={initialStatus} />
    </div>
  )
}

export default function AdminAppliancesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  return (
    <Suspense fallback={<PortalContentSkeleton />}>
      <AdminAppliancesContent searchParams={searchParams} />
    </Suspense>
  )
}
