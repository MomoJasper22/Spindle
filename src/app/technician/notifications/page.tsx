import { Suspense } from 'react'
import { requireRole } from '@/lib/auth/session'
import { getUserNotifications } from '@/lib/data/portal-data'
import { PageSkeleton } from '@/components/shared/page-skeleton'
import { NotificationsPageView } from '@/features/notifications/components/notifications-page-view'

async function TechnicianNotificationsContent() {
  const profile = await requireRole('technician')
  const notifications = await getUserNotifications(profile.user_id, 100)

  return (
    <NotificationsPageView
      userId={profile.user_id}
      initialNotifications={notifications}
      title="Job & Dispatch Notifications"
      subtitle="New job assignments, schedule updates, verified payments, and cancellation alerts."
    />
  )
}

export default function TechnicianNotificationsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TechnicianNotificationsContent />
    </Suspense>
  )
}
