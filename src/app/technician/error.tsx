'use client'

import { PortalErrorView } from '@/components/shared/portal-error-view'

export default function TechnicianError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <PortalErrorView
      title="Technician Portal Error"
      description={error.message || 'Could not load your jobs view. Retry or return to Overview.'}
      homeHref="/technician/dashboard"
      errorDigest={error.digest}
      onReset={reset}
    />
  )
}
