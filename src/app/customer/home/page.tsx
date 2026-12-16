import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireRole } from '@/lib/auth/session'
import {
  getCustomerAppliances,
  getCustomerPayments,
  getCustomerRepairs,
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

  const [appliances, repairs, payments] = await Promise.all([
    getCustomerAppliances(profile.user_id),
    getCustomerRepairs(profile.user_id),
    getCustomerPayments(profile.user_id),
  ])

  return (
    <>
      <CustomerCacheSeeder
        customerId={profile.user_id}
        firstName={profile.first_name}
        appliances={appliances}
        repairs={repairs}
        payments={payments}
      />
      <CustomerHomeView
        firstName={profile.first_name}
        appliances={appliances}
        repairs={repairs}
        payments={payments}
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
