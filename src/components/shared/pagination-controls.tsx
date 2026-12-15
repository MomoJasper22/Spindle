'use client'

import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface PaginationControlsProps {
  page: number
  pageSize: number
  totalCount: number
  onPageChange: (nextPage: number) => void
  isLoading?: boolean
  itemLabel?: string
  className?: string
}

export function PaginationControls({
  page,
  pageSize,
  totalCount,
  onPageChange,
  isLoading = false,
  itemLabel = 'results',
  className,
}: PaginationControlsProps) {
  if (totalCount <= 0) return null

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const start = (safePage - 1) * pageSize + 1
  const end = Math.min(totalCount, safePage * pageSize)

  return (
    <div
      className={cn(
        'flex flex-col gap-2.5 border-t border-border pt-3.5 sm:flex-row sm:items-center sm:justify-between',
        className
      )}
    >
      <p className="text-xs text-muted-foreground tabular-nums">
        Showing <span className="font-semibold text-foreground">{start}&ndash;{end}</span> of{' '}
        <span className="font-semibold text-foreground">{totalCount}</span> {itemLabel}
      </p>

      <div className="flex items-center justify-between gap-2 sm:justify-end">
        {isLoading && (
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
        )}
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onPageChange(safePage - 1)}
            disabled={isLoading || safePage <= 1}
            aria-label="Previous page"
            className="h-9 w-9 p-0 sm:h-9 sm:w-9"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <span className="min-w-[5.5rem] text-center text-xs font-medium text-foreground tabular-nums">
            Page {safePage} of {totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onPageChange(safePage + 1)}
            disabled={isLoading || safePage >= totalPages}
            aria-label="Next page"
            className="h-9 w-9 p-0 sm:h-9 sm:w-9"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  )
}
