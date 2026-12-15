import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireAdminFeature } from '@/lib/auth/session'
import {
  getAdminAppliances,
  getAdminAppointments,
  getAdminPayments,
  getAdminRepairs,
  getAdminTechProfiles,
  getAdminUsers,
} from '@/lib/data/portal-data'
import { AdminRepairsPanel, type WorkflowViewTab } from '@/features/admin/components/repairs-panel'
import {
  AdminCacheSeeder,
  AdminRepairsFallback,
} from '@/features/admin/components/admin-cached-fallbacks'
import { REPAIR_STATUSES } from '@/lib/constants'

export const metadata: Metadata = {
  title: 'Repairs & Dispatch',
}

function resolveStatusFilter(status?: string): string {
  if (status && (REPAIR_STATUSES as readonly string[]).includes(status)) {
    return status
  }
  return 'all'
}

function resolveViewTab(view?: string): WorkflowViewTab {
  if (
    view === 'unassigned' ||
    view === 'scheduled' ||
    view === 'in_progress' ||
    view === 'awaiting_payment' ||
    view === 'completed'
  ) {
    return view
  }
  return 'all'
}

async function AdminRepairsContent({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; ticket?: string; view?: string }>
}) {
  const [profile, params] = await Promise.all([requireAdminFeature('repairs'), searchParams])

  const [repairs, appointments, payments, users, techProfiles, appliances] = await Promise.all([
    getAdminRepairs(),
    getAdminAppointments(),
    getAdminPayments(),
    getAdminUsers(),
    getAdminTechProfiles(),
    getAdminAppliances(),
  ])

  const initialStatusFilter = resolveStatusFilter(params.status)
  const initialView = resolveViewTab(params.view)
  const initialTicketId = params.ticket ?? null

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

      <AdminCacheSeeder
        adminId={profile.user_id}
        adminFirstName={profile.first_name}
        adminPermissions={profile.admin_permissions}
        repairs={repairs}
        appointments={appointments}
        payments={payments}
        users={users}
        techProfiles={techProfiles}
        appliances={appliances}
      />

      <AdminRepairsPanel
        key={`${initialStatusFilter}:${initialView}:${initialTicketId ?? ''}`}
        repairs={repairs}
        appointments={appointments}
        payments={payments}
        users={users}
        techProfiles={techProfiles}
        appliances={appliances}
        initialStatusFilter={initialStatusFilter}
        initialView={initialView}
        initialTicketId={initialTicketId}
      />
    </div>
  )
}

export default function AdminRepairsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; ticket?: string; view?: string }>
}) {
  return (
    <Suspense fallback={<AdminRepairsFallback />}>
      <AdminRepairsContent searchParams={searchParams} />
    </Suspense>
  )
}
