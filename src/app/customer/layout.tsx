import { Suspense } from 'react'
import { requireRole } from '@/lib/auth/session'
import { getUserNotifications } from '@/lib/data/portal-data'
import { formatFullName } from '@/lib/formatters'
import { CustomerShell } from '@/components/shared/customer-shell'
import { PageSkeleton } from '@/components/shared/page-skeleton'

async function CustomerLayoutGuard({ children }: { children: React.ReactNode }) {
  const profile = await requireRole('customer')
  const notifications = await getUserNotifications(profile.user_id, 20)

  return (
    <CustomerShell
      userId={profile.user_id}
      initialNotifications={notifications}
      firstName={profile.first_name}
      userName={formatFullName(profile)}
      avatarUrl={profile.avatar_url}
      avatarPosition={profile.avatar_position}
    >
      {children}
    </CustomerShell>
  )
}

export default function CustomerLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CustomerLayoutGuard>{children}</CustomerLayoutGuard>
    </Suspense>
  )
}
