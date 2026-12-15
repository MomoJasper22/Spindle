import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireRole } from '@/lib/auth/session'
import {
  getTechnicianAppointments,
  getTechnicianPayments,
  getTechnicianRepairs,
  getUserNotifications,
} from '@/lib/data/portal-data'
import { TechnicianOverviewView } from '@/features/technician/components/technician-overview-view'
import { TechnicianDashboardFallback } from '@/features/technician/components/technician-cached-fallbacks'
import { formatTechnicianGreetingName } from '@/lib/formatters'

export const metadata: Metadata = {
  title: 'Technician Overview',
}

async function TechnicianDashboardContent() {
  const profile = await requireRole('technician')

  const [repairs, appointments, payments, notifications] = await Promise.all([
    getTechnicianRepairs(profile.user_id),
    getTechnicianAppointments(profile.user_id),
    getTechnicianPayments(profile.user_id),
    getUserNotifications(profile.user_id, 20),
  ])

  return (
    <TechnicianOverviewView
      techId={profile.user_id}
      techDisplayName={formatTechnicianGreetingName(profile)}
      availabilityStatus={profile.technician_profile?.availability_status ?? 'available'}
      repairs={repairs}
      appointments={appointments}
      payments={payments}
      notifications={notifications}
    />
  )
}

export default function TechnicianDashboardPage() {
  return (
    <Suspense fallback={<TechnicianDashboardFallback />}>
      <TechnicianDashboardContent />
    </Suspense>
  )
}
