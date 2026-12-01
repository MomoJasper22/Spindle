import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import { getAdminAppointments, getAdminUsers } from '@/lib/data/portal-data'
import { AdminAppointmentsPanel } from '@/features/admin/components/appointments-panel'
import {
  AdminAppointmentsFallback,
  AdminCacheSeeder,
} from '@/features/admin/components/admin-cached-fallbacks'

export const metadata: Metadata = {
  title: 'Dispatch Schedule',
}

async function AdminAppointmentsContent() {
  const profile = await requireAdminFeature('appointments')

  const [appointments, users] = await Promise.all([
    getAdminAppointments(),
    getAdminUsers(),
  ])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Dispatch &amp; Appointments
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Assign technicians to service slots, adjust schedules, and confirm field visits.
        </p>
      </div>

      <AdminCacheSeeder
        adminId={profile.user_id}
        adminFirstName={profile.first_name}
        adminPermissions={profile.admin_permissions}
        appointments={appointments}
        users={users}
      />

      <AdminAppointmentsPanel appointments={appointments} users={users} />
    </div>
  )
}

export default function AdminAppointmentsPage() {
  return (
    <Suspense fallback={<AdminAppointmentsFallback />}>
      <AdminAppointmentsContent />
    </Suspense>
  )
}
