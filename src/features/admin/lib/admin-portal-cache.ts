'use client'

import type { AdminFeatureKey } from '@/lib/constants'
import type {
  AppointmentDetailView,
  CustomerApplianceRow,
  NotificationRow,
  PaymentDetailView,
  RepairDetailView,
  TechnicianProfileRow,
  TechnicianStatusLogRow,
  UserWithRole,
} from '@/types/database'

export interface AdminPortalCacheData {
  adminId?: string
  adminFirstName?: string
  adminPermissions?: AdminFeatureKey[] | null
  users?: UserWithRole[]
  techProfiles?: TechnicianProfileRow[]
  appliances?: CustomerApplianceRow[]
  repairs?: RepairDetailView[]
  appointments?: AppointmentDetailView[]
  payments?: PaymentDetailView[]
  statusLogs?: TechnicianStatusLogRow[]
  notifications?: NotificationRow[]
}

let store: AdminPortalCacheData | null = null
const listeners = new Set<() => void>()

function emitChange() {
  for (const listener of listeners) {
    listener()
  }
}

export function subscribeAdminCache(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getAdminCacheSnapshot(): AdminPortalCacheData | null {
  return store
}

export function getAdminCacheServerSnapshot(): AdminPortalCacheData | null {
  return null
}

export function seedAdminCache(patch: AdminPortalCacheData): void {
  if (patch.adminId && store?.adminId && store.adminId !== patch.adminId) {
    store = null
  }

  const next: AdminPortalCacheData = { ...(store ?? {}) }
  if (patch.adminId !== undefined) next.adminId = patch.adminId
  if (patch.adminFirstName !== undefined) next.adminFirstName = patch.adminFirstName
  if (patch.adminPermissions !== undefined) next.adminPermissions = patch.adminPermissions
  if (patch.users !== undefined) next.users = patch.users
  if (patch.techProfiles !== undefined) next.techProfiles = patch.techProfiles
  if (patch.appliances !== undefined) next.appliances = patch.appliances
  if (patch.repairs !== undefined) next.repairs = patch.repairs
  if (patch.appointments !== undefined) next.appointments = patch.appointments
  if (patch.payments !== undefined) next.payments = patch.payments
  if (patch.statusLogs !== undefined) next.statusLogs = patch.statusLogs
  if (patch.notifications !== undefined) next.notifications = patch.notifications

  store = next
  emitChange()
}
