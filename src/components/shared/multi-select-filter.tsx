'use client'

import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'

export interface MultiSelectOption {
  value: string
  label: string
}

interface MultiSelectFilterProps {
  label: string
  allLabel: string
  options: readonly MultiSelectOption[]
  selected: string[]
  onChange: (next: string[]) => void
  className?: string
  triggerClassName?: string
  align?: 'left' | 'right'
  ariaLabel?: string
}

export function MultiSelectFilter({
  label,
  allLabel,
  options,
  selected,
  onChange,
  className,
  triggerClassName,
  align = 'left',
  ariaLabel,
}: MultiSelectFilterProps) {
  const [open, setOpen] = React.useState(false)
  const containerRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!open) return

    function handleMouseDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }

    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  function toggleValue(value: string, checked: boolean) {
    if (checked) {
      if (!selected.includes(value)) {
        onChange([...selected, value])
      }
    } else {
      onChange(selected.filter((item) => item !== value))
    }
  }

  function selectAll() {
    onChange(options.map((opt) => opt.value))
  }

  function clearAll() {
    onChange([])
  }

  const singleOption =
    selected.length === 1 ? options.find((opt) => opt.value === selected[0]) : undefined

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel ?? label}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-input bg-card px-3.5 py-2 text-base sm:text-sm text-foreground shadow-2xs ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring cursor-pointer',
          triggerClassName
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 truncate text-left">
          {selected.length === 0 ? (
            <span className="truncate">{allLabel}</span>
          ) : selected.length === 1 ? (
            <span className="truncate font-medium">{singleOption?.label ?? selected[0]}</span>
          ) : (
            <>
              <span className="truncate font-medium">{label}</span>
              <span className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-bold leading-none text-white tabular-nums">
                {selected.length}
              </span>
            </>
          )}
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground opacity-70 transition-transform',
            open && 'rotate-180'
          )}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-label={ariaLabel ?? label}
          className={cn(
            'absolute top-full z-50 mt-1.5 min-w-[14rem] max-w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-lg',
            align === 'right' ? 'right-0' : 'left-0'
          )}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-border pb-1.5 px-1">
            <button
              type="button"
              onClick={selectAll}
              disabled={options.length === 0 || selected.length === options.length}
              className="text-xs font-semibold text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-40"
            >
              Select All
            </button>
            <button
              type="button"
              onClick={clearAll}
              disabled={selected.length === 0}
              className="text-xs font-semibold text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              Clear
            </button>
          </div>

          <div className="max-h-60 overflow-y-auto overscroll-contain spindle-scroll space-y-0.5 pr-0.5">
            {options.map((opt) => {
              const checked = selected.includes(opt.value)
              return (
                <label
                  key={opt.value}
                  className={cn(
                    'flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-colors',
                    checked ? 'bg-primary-tint/60 font-medium text-foreground' : 'hover:bg-muted'
                  )}
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(v) => toggleValue(opt.value, v === true)}
                  />
                  <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                </label>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
