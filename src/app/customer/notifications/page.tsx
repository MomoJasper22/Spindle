import { Suspense } from 'react'
import { requireRole } from '@/lib/auth/session'
import { getUserNotifications } from '@/lib/data/portal-data'
import { PageSkeleton } from '@/components/shared/page-skeleton'
import { NotificationsPageView } from '@/features/notifications/components/notifications-page-view'

async function CustomerNotificationsContent() {
  const profile = await requireRole('customer')
  const notifications = await getUserNotifications(profile.user_id, 100)

  return (
    <NotificationsPageView
      userId={profile.user_id}
      initialNotifications={notifications}
      title="Notifications"
      subtitle="Booking confirmations, technician dispatch alerts, payment verifications, and refund updates."
    />
  )
}

export default function CustomerNotificationsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CustomerNotificationsContent />
    </Suspense>
  )
}
