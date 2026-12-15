'use client'

import * as React from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import {
  dismissToast,
  getServerToastSnapshot,
  getToastSnapshot,
  subscribeToast,
  type ToastItem,
} from '@/lib/toast'
import { cn } from '@/lib/utils'

function ToastCard({ item }: { item: ToastItem }) {
  const remainingRef = React.useRef(item.durationMs)
  const startedAtRef = React.useRef<number>(0)
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const startTimer = React.useCallback(() => {
    clearTimer()
    if (remainingRef.current <= 0) {
      dismissToast(item.id)
      return
    }
    startedAtRef.current = Date.now()
    timerRef.current = setTimeout(() => {
      dismissToast(item.id)
    }, remainingRef.current)
  }, [clearTimer, item.id])

  const pauseTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      const elapsed = Date.now() - startedAtRef.current
      remainingRef.current = Math.max(0, remainingRef.current - elapsed)
      clearTimer()
    }
  }, [clearTimer])

  React.useEffect(() => {
    startTimer()
    return clearTimer
  }, [startTimer, clearTimer])

  const isError = item.type === 'error'
  const isSuccess = item.type === 'success'

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      onMouseEnter={pauseTimer}
      onMouseLeave={startTimer}
      onFocus={pauseTimer}
      onBlur={startTimer}
      className={cn(
        'pointer-events-auto flex items-start gap-3 rounded-xl border bg-card px-3.5 py-3 text-sm text-foreground shadow-[0_14px_32px_-12px_rgba(20,27,41,0.22),0_4px_12px_rgba(20,27,41,0.08)]',
        isError
          ? 'border-rose-300'
          : isSuccess
            ? 'border-emerald-300'
            : 'border-primary/30'
      )}
    >
      <div
        className={cn(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
          isError
            ? 'bg-rose-50 text-rose-600'
            : isSuccess
              ? 'bg-emerald-50 text-emerald-600'
              : 'bg-primary-tint text-primary'
        )}
      >
        {isError ? (
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
        ) : isSuccess ? (
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Info className="h-4 w-4" aria-hidden="true" />
        )}
      </div>

      <p className="min-w-0 flex-1 pt-0.5 text-sm font-medium leading-snug text-foreground">
        {item.message}
      </p>

      <button
        type="button"
        onClick={() => dismissToast(item.id)}
        aria-label="Dismiss notification"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}

export function Toaster() {
  const items = React.useSyncExternalStore(
    subscribeToast,
    getToastSnapshot,
    getServerToastSnapshot
  )

  if (items.length === 0) return null

  return (
    <div
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-3 top-3 z-[100] flex flex-col gap-2.5 sm:inset-x-auto sm:right-5 sm:top-5 sm:w-full sm:max-w-sm"
    >
      {items.map((item) => (
        <ToastCard key={item.id} item={item} />
      ))}
    </div>
  )
}
