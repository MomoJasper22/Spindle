import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import { getAdminPayments, getAdminRepairs } from '@/lib/data/portal-data'
import { AdminPaymentsPanel } from '@/features/admin/components/payments-panel'
import {
  AdminCacheSeeder,
  AdminPaymentsFallback,
} from '@/features/admin/components/admin-cached-fallbacks'

export const metadata: Metadata = {
  title: 'Payment Ledger',
}

async function AdminPaymentsContent() {
  const profile = await requireAdminFeature('payments')

  const [payments, repairs] = await Promise.all([
    getAdminPayments(),
    getAdminRepairs(),
  ])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Payment Ledger
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Verify digital transfers and field collections or record walk-in payments.
        </p>
      </div>

      <AdminCacheSeeder
        adminId={profile.user_id}
        adminFirstName={profile.first_name}
        adminPermissions={profile.admin_permissions}
        payments={payments}
        repairs={repairs}
      />

      <AdminPaymentsPanel payments={payments} repairs={repairs} />
    </div>
  )
}

export default function AdminPaymentsPage() {
  return (
    <Suspense fallback={<AdminPaymentsFallback />}>
      <AdminPaymentsContent />
    </Suspense>
  )
}
