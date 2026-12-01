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
import { AdminAppointmentsPanel } from './appointments-panel'
import { ExecutiveSummaryPanel } from './executive-summary-panel'
import { AdminPaymentsPanel } from './payments-panel'
import { AdminRepairsPanel } from './repairs-panel'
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
    users,
    techProfiles,
    appliances,
    repairs,
    appointments,
    payments,
    statusLogs,
    activityLogs,
  } = props

  React.useEffect(() => {
    seedAdminCache({
      adminId,
      adminFirstName,
      adminPermissions,
      users,
      techProfiles,
      appliances,
      repairs,
      appointments,
      payments,
      statusLogs,
      activityLogs,
    })
  }, [
    adminId,
    adminFirstName,
    adminPermissions,
    users,
    techProfiles,
    appliances,
    repairs,
    appointments,
    payments,
    statusLogs,
    activityLogs,
  ])

  return null
}

export function AdminDashboardFallback() {
  const cached = useAdminPortalCache()
  if (
    !cached?.adminFirstName ||
    !cached.users ||
    !cached.techProfiles ||
    !cached.appliances ||
    !cached.repairs ||
    !cached.payments ||
    !cached.activityLogs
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
          Revenue, active dispatch volume, pending verifications, and recent audit activity.
        </p>
      </div>

      <ExecutiveSummaryPanel
        users={cached.users}
        techProfiles={cached.techProfiles}
        appliances={cached.appliances}
        repairs={cached.repairs}
        payments={cached.payments}
        activityLogs={cached.activityLogs}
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
          Repair Tickets
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Create walk-in tickets, assign technicians, update costs, and track repair progress.
        </p>
      </div>

      <AdminRepairsPanel
        repairs={cached.repairs}
        users={cached.users}
        appliances={cached.appliances}
      />
    </div>
  )
}

export function AdminAppointmentsFallback() {
  const cached = useAdminPortalCache()
  if (!cached?.appointments || !cached.users) {
    return <PortalContentSkeleton />
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Dispatch &amp; Appointments
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Assign technicians to service slots, adjust schedules, and confirm field visits.
        </p>
      </div>

      <AdminAppointmentsPanel appointments={cached.appointments} users={cached.users} />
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

export function AdminTechniciansFallback() {
  const cached = useAdminPortalCache()
  if (
    !cached?.users ||
    !cached.techProfiles ||
    !cached.repairs ||
    !cached.appointments ||
    !cached.payments ||
    !cached.statusLogs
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
          Monitor field workload, click a technician to inspect productivity, and assign specializations or daily job limits.
        </p>
      </div>

      <TechniciansPanel
        users={cached.users}
        techProfiles={cached.techProfiles}
        repairs={cached.repairs}
        appointments={cached.appointments}
        payments={cached.payments}
        statusLogs={cached.statusLogs}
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
  if (pathname === '/admin/appointments') {
    return <AdminAppointmentsFallback />
  }
  if (pathname === '/admin/payments') {
    return <AdminPaymentsFallback />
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
