import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import { getAdminPayments } from '@/lib/data/portal-data'
import { AdminRevenuePanel } from '@/features/admin/components/revenue-panel'
import {
  AdminCacheSeeder,
  AdminRevenueFallback,
} from '@/features/admin/components/admin-cached-fallbacks'

export const metadata: Metadata = {
  title: 'Revenue Analytics',
}

async function AdminRevenueContent() {
  const profile = await requireAdminFeature('revenue')
  const payments = await getAdminPayments()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Revenue Analytics
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Analyze net revenue, gross collections, non-refundable service fees, and refunds by date range.
        </p>
      </div>

      <AdminCacheSeeder
        adminId={profile.user_id}
        adminFirstName={profile.first_name}
        adminPermissions={profile.admin_permissions}
        adminIsSystemAdmin={profile.is_system_admin}
        payments={payments}
      />

      <AdminRevenuePanel payments={payments} />
    </div>
  )
}

export default function AdminRevenuePage() {
  return (
    <Suspense fallback={<AdminRevenueFallback />}>
      <AdminRevenueContent />
    </Suspense>
  )
}
