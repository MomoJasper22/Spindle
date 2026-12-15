'use client'

import type {
  AppointmentDetailView,
  PaymentDetailView,
  RepairDetailView,
} from '@/types/database'

export interface TechnicianPortalCacheData {
  techId?: string
  techDisplayName?: string
  repairs?: RepairDetailView[]
  appointments?: AppointmentDetailView[]
  payments?: PaymentDetailView[]
}

let store: TechnicianPortalCacheData | null = null
const listeners = new Set<() => void>()

function emitChange() {
  for (const listener of listeners) {
    listener()
  }
}

export function subscribeTechnicianCache(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getTechnicianCacheSnapshot(): TechnicianPortalCacheData | null {
  return store
}

export function getTechnicianCacheServerSnapshot(): TechnicianPortalCacheData | null {
  return null
}

export function seedTechnicianCache(patch: TechnicianPortalCacheData): void {
  if (patch.techId && store?.techId && store.techId !== patch.techId) {
    store = null
  }

  const next: TechnicianPortalCacheData = { ...(store ?? {}) }
  if (patch.techId !== undefined) next.techId = patch.techId
  if (patch.techDisplayName !== undefined) next.techDisplayName = patch.techDisplayName
  if (patch.repairs !== undefined) next.repairs = patch.repairs
  if (patch.appointments !== undefined) next.appointments = patch.appointments
  if (patch.payments !== undefined) next.payments = patch.payments

  store = next
  emitChange()
}
