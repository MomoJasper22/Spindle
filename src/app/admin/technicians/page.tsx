import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import { TechniciansPanel } from '@/features/admin/components/technicians-panel'
import { PortalContentSkeleton } from '@/components/shared/page-skeleton'

export const metadata: Metadata = {
  title: 'Technician Roster',
}

async function AdminTechniciansContent() {
  await requireAdminFeature('technicians')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Technician Roster
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Monitor field workload, click a technician to inspect productivity, and manage branch assignments or specializations.
        </p>
      </div>

      <TechniciansPanel />
    </div>
  )
}

export default function AdminTechniciansPage() {
  return (
    <Suspense fallback={<PortalContentSkeleton />}>
      <AdminTechniciansContent />
    </Suspense>
  )
}
