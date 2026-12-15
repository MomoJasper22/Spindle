'use client'

import * as React from 'react'

export type ToastType = 'success' | 'error' | 'info'

export interface ToastItem {
  id: string
  type: ToastType
  message: string
  durationMs: number
}

const MAX_VISIBLE_TOASTS = 4
const DEDUPE_WINDOW_MS = 600
const EMPTY_TOASTS: ToastItem[] = []

let toasts: ToastItem[] = []
const listeners = new Set<() => void>()
let toastCounter = 0
let lastPush: { key: string; at: number; id: string } | null = null

function emitChange() {
  for (const listener of listeners) {
    listener()
  }
}

export function subscribeToast(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getToastSnapshot(): ToastItem[] {
  return toasts
}

export function getServerToastSnapshot(): ToastItem[] {
  return EMPTY_TOASTS
}

export function showToast(type: ToastType, message: string, durationMs?: number): string {
  const trimmed = message.trim()
  if (!trimmed) return ''

  const now = Date.now()
  const key = `${type}:${trimmed}`

  if (lastPush && lastPush.key === key && now - lastPush.at < DEDUPE_WINDOW_MS) {
    return lastPush.id
  }

  toastCounter += 1
  const id = `spindle-toast-${now}-${toastCounter}`
  const resolvedDuration = durationMs ?? (type === 'error' ? 6000 : 4500)

  const nextItem: ToastItem = {
    id,
    type,
    message: trimmed,
    durationMs: resolvedDuration,
  }

  lastPush = { key, at: now, id }
  const nextList = [...toasts, nextItem]
  toasts = nextList.length > MAX_VISIBLE_TOASTS ? nextList.slice(nextList.length - MAX_VISIBLE_TOASTS) : nextList
  emitChange()

  return id
}

export function dismissToast(id: string): void {
  const next = toasts.filter((item) => item.id !== id)
  if (next.length !== toasts.length) {
    toasts = next
    emitChange()
  }
}

export function clearToasts(): void {
  if (toasts.length > 0) {
    toasts = []
    emitChange()
  }
}

export const toast = {
  success: (message: string, durationMs?: number) => showToast('success', message, durationMs),
  error: (message: string, durationMs?: number) => showToast('error', message, durationMs),
  info: (message: string, durationMs?: number) => showToast('info', message, durationMs),
  dismiss: dismissToast,
  clear: clearToasts,
}

export function useInitialToast(
  notice?: { type: ToastType; message: string } | null
): void {
  const shownKeyRef = React.useRef<string | null>(null)
  const type = notice?.type ?? null
  const message = notice?.message ?? null

  React.useEffect(() => {
    if (!type || !message) {
      shownKeyRef.current = null
      return
    }
    const key = `${type}:${message}`
    if (shownKeyRef.current === key) return
    shownKeyRef.current = key
    showToast(type, message)
  }, [type, message])
}
