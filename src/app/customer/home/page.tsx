import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireRole } from '@/lib/auth/session'
import {
  getCustomerAppliances,
  getCustomerAppointments,
  getCustomerPayments,
  getCustomerRepairs,
  getUserNotifications,
} from '@/lib/data/portal-data'
import { CustomerHomeView } from '@/features/customer/components/customer-home-view'
import {
  CustomerCacheSeeder,
  CustomerHomeFallback,
} from '@/features/customer/components/customer-cached-fallbacks'

export const metadata: Metadata = {
  title: 'Home',
}

async function CustomerHomeContent() {
  const profile = await requireRole('customer')

  const [appliances, repairs, appointments, payments, notifications] = await Promise.all([
    getCustomerAppliances(profile.user_id),
    getCustomerRepairs(profile.user_id),
    getCustomerAppointments(profile.user_id),
    getCustomerPayments(profile.user_id),
    getUserNotifications(profile.user_id, 20),
  ])

  return (
    <>
      <CustomerCacheSeeder
        customerId={profile.user_id}
        firstName={profile.first_name}
        appliances={appliances}
        repairs={repairs}
        appointments={appointments}
        payments={payments}
        notifications={notifications}
      />
      <CustomerHomeView
        firstName={profile.first_name}
        appliances={appliances}
        repairs={repairs}
        appointments={appointments}
        payments={payments}
        notifications={notifications}
      />
    </>
  )
}

export default function CustomerHomePage() {
  return (
    <Suspense fallback={<CustomerHomeFallback />}>
      <CustomerHomeContent />
    </Suspense>
  )
}
