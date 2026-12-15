import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import { getAdminUsers } from '@/lib/data/portal-data'
import { UsersPanel } from '@/features/admin/components/users-panel'
import {
  AdminCacheSeeder,
  AdminUsersFallback,
} from '@/features/admin/components/admin-cached-fallbacks'

export const metadata: Metadata = {
  title: 'Users Directory',
}

async function AdminUsersContent() {
  const profile = await requireAdminFeature('users')
  const users = await getAdminUsers()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Users Directory
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage customer, technician, and administrator accounts across Philippine branches.
        </p>
      </div>

      <AdminCacheSeeder
        adminId={profile.user_id}
        adminFirstName={profile.first_name}
        adminPermissions={profile.admin_permissions}
        adminIsSystemAdmin={profile.is_system_admin}
        users={users}
      />

      <UsersPanel
        users={users}
        currentAdminId={profile.user_id}
        currentAdminPermissions={profile.admin_permissions}
        currentAdminIsSystemAdmin={profile.is_system_admin}
      />
    </div>
  )
}

export default function AdminUsersPage() {
  return (
    <Suspense fallback={<AdminUsersFallback />}>
      <AdminUsersContent />
    </Suspense>
  )
}
