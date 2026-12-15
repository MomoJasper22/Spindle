'use client'

import Link from 'next/link'
import { AlertTriangle, Home, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

interface PortalErrorViewProps {
  title?: string
  description?: string
  homeHref?: string
  errorDigest?: string
  onReset: () => void
}

export function PortalErrorView({
  title = 'Something went wrong',
  description = 'An unexpected error interrupted this view. You can retry safely or return to your home screen.',
  homeHref = '/',
  errorDigest,
  onReset,
}: PortalErrorViewProps) {
  return (
    <div className="flex min-h-[60dvh] items-center justify-center p-4">
      <Card className="w-full max-w-md border-rose-200 bg-card shadow-sm">
        <CardContent standalone className="space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-700">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-heading text-xl font-bold text-foreground">{title}</h1>
            <p className="text-sm text-muted-foreground">{description}</p>
            {errorDigest && (
              <p className="font-mono text-[11px] text-muted-foreground">Ref: {errorDigest}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <Button type="button" onClick={onReset}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Try Again</span>
            </Button>
            <Button asChild variant="outline">
              <Link href={homeHref}>
                <Home className="h-4 w-4" aria-hidden="true" />
                <span>Go Home</span>
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
