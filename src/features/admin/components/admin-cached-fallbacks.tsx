'use client'

import * as React from 'react'
import { usePathname } from 'next/navigation'
import { PortalContentSkeleton } from '@/components/shared/page-skeleton'
import {
  getAdminCacheServerSnapshot,
  getAdminCacheSnapshot,
  seedAdminCache,
  subscribeAdminCache,
  type AdminPortalCacheData,
} from '../lib/admin-portal-cache'
import { AdminAppliancesPanel } from './appliances-panel'
import { ExecutiveSummaryPanel } from './executive-summary-panel'
import { AdminPaymentsPanel } from './payments-panel'
import { AdminRepairsPanel } from './repairs-panel'
import { AdminRevenuePanel } from './revenue-panel'
import { TechniciansPanel } from './technicians-panel'
import { UsersPanel } from './users-panel'

function useAdminPortalCache() {
  return React.useSyncExternalStore(
    subscribeAdminCache,
    getAdminCacheSnapshot,
    getAdminCacheServerSnapshot
  )
}

export function AdminCacheSeeder(props: AdminPortalCacheData) {
  const {
    adminId,
    adminFirstName,
    adminPermissions,
    adminIsSystemAdmin,
    users,
    appliances,
    repairs,
    appointments,
    payments,
    notifications,
  } = props

  React.useEffect(() => {
    seedAdminCache({
      adminId,
      adminFirstName,
      adminPermissions,
      adminIsSystemAdmin,
      users,
      appliances,
      repairs,
      appointments,
      payments,
      notifications,
    })
  }, [
    adminId,
    adminFirstName,
    adminPermissions,
    adminIsSystemAdmin,
    users,
    appliances,
    repairs,
    appointments,
    payments,
    notifications,
  ])

  return null
}

export function AdminDashboardFallback() {
  const cached = useAdminPortalCache()
  if (
    !cached?.adminFirstName ||
    !cached.users ||
    !cached.appliances ||
    !cached.repairs ||
    !cached.payments ||
    !cached.notifications
  ) {
    return <PortalContentSkeleton />
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Operations Overview, {cached.adminFirstName}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Revenue, active dispatch volume, pending verifications, and live operational alerts.
        </p>
      </div>

      <ExecutiveSummaryPanel
        users={cached.users}
        appliances={cached.appliances}
        repairs={cached.repairs}
        payments={cached.payments}
        notifications={cached.notifications}
      />
    </div>
  )
}

export function AdminRepairsFallback() {
  const cached = useAdminPortalCache()
  if (!cached?.repairs || !cached.users || !cached.appliances) {
    return <PortalContentSkeleton />
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Repairs &amp; Dispatch
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Create tickets, prioritize urgent repairs, dispatch technicians without double-booking, and track billing.
        </p>
      </div>

      <AdminRepairsPanel
        repairs={cached.repairs}
        appointments={cached.appointments}
        payments={cached.payments}
        users={cached.users}
        appliances={cached.appliances}
      />
    </div>
  )
}

export function AdminPaymentsFallback() {
  const cached = useAdminPortalCache()
  if (!cached?.payments || !cached.repairs) {
    return <PortalContentSkeleton />
  }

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

      <AdminPaymentsPanel payments={cached.payments} repairs={cached.repairs} />
    </div>
  )
}

export function AdminRevenueFallback() {
  const cached = useAdminPortalCache()
  if (!cached?.payments) {
    return <PortalContentSkeleton />
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Revenue Analytics
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Analyze net revenue, gross collections, non-refundable service fees, and refunds by date range.
        </p>
      </div>

      <AdminRevenuePanel payments={cached.payments} />
    </div>
  )
}

export function AdminTechniciansFallback() {
  const cached = useAdminPortalCache()
  if (
    !cached?.users ||
    !cached.repairs ||
    !cached.appointments ||
    !cached.payments
  ) {
    return <PortalContentSkeleton />
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Technician Roster
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Monitor field workload, click a technician to inspect productivity, and manage branch assignments or specializations.
        </p>
      </div>

      <TechniciansPanel
        users={cached.users}
        repairs={cached.repairs}
        appointments={cached.appointments}
        payments={cached.payments}
      />
    </div>
  )
}

export function AdminAppliancesFallback() {
  const cached = useAdminPortalCache()
  if (!cached?.appliances || !cached.users) {
    return <PortalContentSkeleton />
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Appliances Registry
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Verify customer-registered units, review serial numbers, and manage unit records.
        </p>
      </div>

      <AdminAppliancesPanel appliances={cached.appliances} users={cached.users} />
    </div>
  )
}

export function AdminUsersFallback() {
  const cached = useAdminPortalCache()
  if (!cached?.users || !cached.adminId || cached.adminPermissions === undefined) {
    return <PortalContentSkeleton />
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Users Directory
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage customer, technician, and administrator accounts across Philippine branches.
        </p>
      </div>

      <UsersPanel
        users={cached.users}
        currentAdminId={cached.adminId}
        currentAdminPermissions={cached.adminPermissions}
        currentAdminIsSystemAdmin={Boolean(cached.adminIsSystemAdmin)}
      />
    </div>
  )
}

export function AdminRouteFallback() {
  const pathname = usePathname()

  if (pathname === '/admin/dashboard') {
    return <AdminDashboardFallback />
  }
  if (pathname === '/admin/repairs') {
    return <AdminRepairsFallback />
  }
  if (pathname === '/admin/payments') {
    return <AdminPaymentsFallback />
  }
  if (pathname === '/admin/revenue') {
    return <AdminRevenueFallback />
  }
  if (pathname === '/admin/technicians') {
    return <AdminTechniciansFallback />
  }
  if (pathname === '/admin/appliances') {
    return <AdminAppliancesFallback />
  }
  if (pathname === '/admin/users') {
    return <AdminUsersFallback />
  }

  return <PortalContentSkeleton />
}
