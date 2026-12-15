import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import {
  getAdminAppliances,
  getAdminPayments,
  getAdminRepairs,
  getAdminTechProfiles,
  getAdminUsers,
  getUserNotifications,
} from '@/lib/data/portal-data'
import { ExecutiveSummaryPanel } from '@/features/admin/components/executive-summary-panel'
import {
  AdminCacheSeeder,
  AdminDashboardFallback,
} from '@/features/admin/components/admin-cached-fallbacks'

export const metadata: Metadata = {
  title: 'Admin Overview',
}

async function AdminDashboardContent() {
  const profile = await requireAdminFeature('dashboard')

  const [users, techProfiles, appliances, repairs, payments, notifications] = await Promise.all([
    getAdminUsers(),
    getAdminTechProfiles(),
    getAdminAppliances(),
    getAdminRepairs(),
    getAdminPayments(),
    getUserNotifications(profile.user_id, 20),
  ])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Operations Overview, {profile.first_name}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Revenue, active dispatch volume, pending verifications, and live operational alerts.
        </p>
      </div>

      <AdminCacheSeeder
        adminId={profile.user_id}
        adminFirstName={profile.first_name}
        adminPermissions={profile.admin_permissions}
        users={users}
        techProfiles={techProfiles}
        appliances={appliances}
        repairs={repairs}
        payments={payments}
        notifications={notifications}
      />

      <ExecutiveSummaryPanel
        users={users}
        techProfiles={techProfiles}
        appliances={appliances}
        repairs={repairs}
        payments={payments}
        notifications={notifications}
      />
    </div>
  )
}

export default function AdminDashboardPage() {
  return (
    <Suspense fallback={<AdminDashboardFallback />}>
      <AdminDashboardContent />
    </Suspense>
  )
}
