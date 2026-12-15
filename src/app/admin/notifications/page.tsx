import { Suspense } from 'react'
import { isFullAdmin, requireRole } from '@/lib/auth/session'
import { getUserNotifications } from '@/lib/data/portal-data'
import { PageSkeleton } from '@/components/shared/page-skeleton'
import { NotificationsPageView } from '@/features/notifications/components/notifications-page-view'

async function AdminNotificationsContent({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const [profile, params] = await Promise.all([requireRole('admin'), searchParams])
  const notifications = await getUserNotifications(profile.user_id, 100)
  const fullAdmin = isFullAdmin(profile)

  return (
    <NotificationsPageView
      userId={profile.user_id}
      initialNotifications={notifications}
      title="Notifications & System Alerts"
      subtitle={
        fullAdmin
          ? 'Operational dispatches, payment verification alerts, refund requests, and system diagnostics.'
          : 'Operational dispatches, payment verifications, and refund alerts for your workspace.'
      }
      showSystemErrors={fullAdmin}
      initialTab={params.tab}
    />
  )
}

export default function AdminNotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminNotificationsContent searchParams={searchParams} />
    </Suspense>
  )
}
