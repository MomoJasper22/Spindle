'use client'

import { PortalErrorView } from '@/components/shared/portal-error-view'

export default function CustomerError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <PortalErrorView
      title="Unable to load this page"
      description={error.message || 'Something interrupted your portal view. Try refreshing below.'}
      homeHref="/customer/home"
      errorDigest={error.digest}
      onReset={reset}
    />
  )
}
