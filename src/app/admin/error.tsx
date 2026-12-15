'use client'

import { PortalErrorView } from '@/components/shared/portal-error-view'

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <PortalErrorView
      title="Admin Workspace Error"
      description={error.message || 'Could not load this admin view. Retry or return to the dashboard.'}
      homeHref="/admin/dashboard"
      errorDigest={error.digest}
      onReset={reset}
    />
  )
}
