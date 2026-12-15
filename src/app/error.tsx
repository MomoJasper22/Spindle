'use client'

import { PortalErrorView } from '@/components/shared/portal-error-view'

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <PortalErrorView
      title="We hit an unexpected snag"
      description={error.message || 'Please try again or return to the Spindle home page.'}
      homeHref="/"
      errorDigest={error.digest}
      onReset={reset}
    />
  )
}
