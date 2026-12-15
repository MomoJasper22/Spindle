'use client'

import * as React from 'react'
import { Check, ChevronsUpDown, Loader2, Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface ComboboxOption {
  value: string
  label: string
  sublabel?: string
  keywords?: string
  disabled?: boolean
}

interface SearchableComboboxProps {
  id?: string
  options: ComboboxOption[]
  value: string
  onValueChange: (value: string) => void
  onSearchChange?: (query: string) => void
  isLoading?: boolean
  selectedOptionFallback?: ComboboxOption | null
  placeholder?: string
  searchPlaceholder?: string
  emptyMessage?: string
  disabled?: boolean
  ariaLabel?: string
  className?: string
}

export function SearchableCombobox({
  id,
  options,
  value,
  onValueChange,
  onSearchChange,
  isLoading = false,
  selectedOptionFallback = null,
  placeholder = 'Select an option...',
  searchPlaceholder = 'Search...',
  emptyMessage = 'No matching results.',
  disabled = false,
  ariaLabel,
  className,
}: SearchableComboboxProps) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [highlightedIndex, setHighlightedIndex] = React.useState(0)
  const containerRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const onSearchChangeRef = React.useRef(onSearchChange)
  const listboxId = React.useId()

  React.useEffect(() => {
    onSearchChangeRef.current = onSearchChange
  }, [onSearchChange])

  const selectedOption = React.useMemo(() => {
    const matched = options.find((opt) => opt.value === value)
    if (matched) return matched
    if (selectedOptionFallback && selectedOptionFallback.value === value) {
      return selectedOptionFallback
    }
    return null
  }, [options, value, selectedOptionFallback])

  const filtered = React.useMemo(() => {
    if (onSearchChange) return options
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((opt) => {
      const haystack = `${opt.label} ${opt.sublabel ?? ''} ${opt.keywords ?? ''} ${opt.value}`.toLowerCase()
      return haystack.includes(q)
    })
  }, [options, query, onSearchChange])

  const setOpenState = React.useCallback((nextOpen: boolean) => {
    setOpen(nextOpen)
    if (nextOpen) {
      setHighlightedIndex(0)
    } else {
      setQuery('')
    }
  }, [])

  React.useEffect(() => {
    if (!open || !onSearchChangeRef.current) return
    const timer = window.setTimeout(() => {
      onSearchChangeRef.current?.(query)
    }, query ? 220 : 0)
    return () => window.clearTimeout(timer)
  }, [open, query])

  React.useEffect(() => {
    if (!open) return
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenState(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [open, setOpenState])

  React.useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  function selectOption(opt: ComboboxOption) {
    if (opt.disabled) return
    onValueChange(opt.value)
    setOpenState(false)
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        if (!disabled) setOpenState(true)
      }
      return
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      setOpenState(false)
      return
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlightedIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlightedIndex((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
      )
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = filtered[highlightedIndex]
      if (target) selectOption(target)
    }
  }

  return (
    <div ref={containerRef} className={cn('relative', className)} onKeyDown={handleKeyDown}>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabel ?? placeholder}
        disabled={disabled}
        onClick={() => !disabled && setOpenState(!open)}
        className={cn(
          'flex min-h-10 w-full items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 py-2 text-left text-sm shadow-2xs transition-colors',
          'hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          'disabled:cursor-not-allowed disabled:opacity-50',
          open && 'ring-2 ring-ring border-primary'
        )}
      >
        <span className="min-w-0 flex-1 truncate">
          {selectedOption ? (
            <span className="flex flex-col">
              <span className="truncate font-medium text-foreground">{selectedOption.label}</span>
              {selectedOption.sublabel && (
                <span className="truncate text-[11px] text-muted-foreground">
                  {selectedOption.sublabel}
                </span>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-xl border border-border bg-card shadow-lg">
          <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-2.5 py-2">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setHighlightedIndex(0)
              }}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {isLoading ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
            ) : query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <ul
            id={listboxId}
            role="listbox"
            className="max-h-60 overflow-y-auto p-1 text-sm"
          >
            {isLoading && filtered.length === 0 ? (
              <li className="px-3 py-5 text-center text-xs text-muted-foreground">
                Searching...
              </li>
            ) : filtered.length === 0 ? (
              <li className="px-3 py-5 text-center text-xs text-muted-foreground">
                {emptyMessage}
              </li>
            ) : (
              filtered.map((opt, index) => {
                const isSelected = opt.value === value
                const isHighlighted = index === highlightedIndex
                return (
                  <li
                    key={opt.value}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={opt.disabled}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onClick={() => selectOption(opt)}
                    className={cn(
                      'flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors',
                      isHighlighted && 'bg-muted/80',
                      isSelected && 'bg-primary-tint/60 text-primary',
                      opt.disabled && 'cursor-not-allowed opacity-50'
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">{opt.label}</p>
                      {opt.sublabel && (
                        <p className="truncate text-xs text-muted-foreground">{opt.sublabel}</p>
                      )}
                    </div>
                    {isSelected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                  </li>
                )
              })
            )}
          </ul>
        </div>
      )}
    </div>
  )
}
