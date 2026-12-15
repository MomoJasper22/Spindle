import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import { PAYMENT_STATUSES } from '@/lib/constants'
import { AdminPaymentsPanel } from '@/features/admin/components/payments-panel'
import { PortalContentSkeleton } from '@/components/shared/page-skeleton'

export const metadata: Metadata = {
  title: 'Payment Ledger',
}

async function AdminPaymentsContent({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  const [, params] = await Promise.all([requireAdminFeature('payments'), searchParams])
  const initialStatus =
    params.status && (PAYMENT_STATUSES as readonly string[]).includes(params.status)
      ? params.status
      : undefined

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

      <AdminPaymentsPanel key={initialStatus ?? 'default'} initialStatus={initialStatus} />
    </div>
  )
}

export default function AdminPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  return (
    <Suspense fallback={<PortalContentSkeleton />}>
      <AdminPaymentsContent searchParams={searchParams} />
    </Suspense>
  )
}
