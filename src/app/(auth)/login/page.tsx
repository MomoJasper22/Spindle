import { Suspense } from 'react'
import type { Metadata } from 'next'
import { LoginForm } from '@/features/auth/components/login-form'
import { Skeleton } from '@/components/ui/skeleton'

export const metadata: Metadata = {
  title: 'Sign In',
}

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; reset?: string }>
}) {
  const params = await searchParams
  const initialError =
    params.error === 'account_inactive'
      ? 'This account is currently paused. Please contact Spindle support to reopen it.'
      : null
  const initialSuccess =
    params.reset === '1'
      ? 'Your password has been reset. Please sign in with your new password.'
      : null

  return <LoginForm initialError={initialError} initialSuccess={initialSuccess} />
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; reset?: string }>
}) {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      }
    >
      <LoginContent searchParams={searchParams} />
    </Suspense>
  )
}
