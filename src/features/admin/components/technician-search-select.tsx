'use client'

import * as React from 'react'
import { Check, ChevronsUpDown, Filter, Loader2, Search, X } from 'lucide-react'
import { type ComboboxOption } from '@/components/shared/searchable-combobox'
import { APPLIANCE_CATEGORIES, SERVICE_BRANCHES } from '@/lib/constants'
import { formatFullName } from '@/lib/formatters'
import { cn } from '@/lib/utils'
import type { UserWithRole } from '@/types/database'
import { lookupActiveTechniciansAction } from '../actions/admin-query-actions'

export interface TechnicianSearchSelectProps {
  id?: string
  value: string
  onValueChange: (value: string) => void
  selectedFallback?: ComboboxOption | null
  allowUnassigned?: boolean
  disabled?: boolean
  getDailyLoad?: (techId: string) => number
  placeholder?: string
  ariaLabel?: string
  className?: string
}

export function TechnicianSearchSelect({
  id,
  value,
  onValueChange,
  selectedFallback = null,
  allowUnassigned = false,
  disabled = false,
  getDailyLoad,
  placeholder = 'Search technician...',
  ariaLabel = 'Dispatch Technician',
  className,
}: TechnicianSearchSelectProps) {
  const [comboOpen, setComboOpen] = React.useState(false)
  const [filterOpen, setFilterOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [branchFilter, setBranchFilter] = React.useState('')
  const [specializationFilter, setSpecializationFilter] = React.useState('')
  const [results, setResults] = React.useState<UserWithRole[]>([])
  const [isLoading, setIsLoading] = React.useState(false)
  const [selectedCache, setSelectedCache] = React.useState<ComboboxOption | null>(null)
  const [highlightedIndex, setHighlightedIndex] = React.useState(0)

  const containerRef = React.useRef<HTMLDivElement>(null)
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const listboxId = React.useId()

  const activeFilterCount = (branchFilter ? 1 : 0) + (specializationFilter ? 1 : 0)
  const hasSearchCriteria =
    query.trim().length > 0 || branchFilter !== '' || specializationFilter !== ''

  const options = React.useMemo<ComboboxOption[]>(() => {
    const displayedTechs = hasSearchCriteria ? results : []
    return displayedTechs.map((tech) => {
      const specs = tech.specializations ?? []
      const specsSummary =
        specs.length > 0
          ? `${specs.slice(0, 2).join(', ')}${specs.length > 2 ? ` +${specs.length - 2}` : ''}`
          : 'General'
      const load = getDailyLoad ? getDailyLoad(tech.user_id) : null
      const loadSuffix =
        load !== null ? ` · ${load} visit${load === 1 ? '' : 's'} that day` : ''

      return {
        value: tech.user_id,
        label: formatFullName(tech),
        sublabel: `${tech.branch_location || 'Unassigned hub'} · ${specsSummary}${loadSuffix}`,
      }
    })
  }, [hasSearchCriteria, results, getDailyLoad])

  const selectedOption = React.useMemo(() => {
    if (!value) return null
    const fromOptions = options.find((opt) => opt.value === value)
    if (fromOptions) return fromOptions
    if (selectedCache && selectedCache.value === value) return selectedCache
    if (selectedFallback && selectedFallback.value === value) return selectedFallback
    return { value, label: value }
  }, [value, options, selectedCache, selectedFallback])

  const setComboOpenState = React.useCallback((nextOpen: boolean) => {
    setComboOpen(nextOpen)
    if (nextOpen) {
      setFilterOpen(false)
      setHighlightedIndex(0)
    } else {
      setQuery('')
    }
  }, [])

  React.useEffect(() => {
    if (!comboOpen) return
    const trimmed = query.trim()
    if (!trimmed && !branchFilter && !specializationFilter) return

    let cancelled = false
    const delay = trimmed ? 220 : 0
    const timer = window.setTimeout(() => {
      setIsLoading(true)
      void lookupActiveTechniciansAction(trimmed, {
        branch: branchFilter || undefined,
        specialization: specializationFilter || undefined,
      })
        .then((list) => {
          if (!cancelled) {
            setResults(list)
          }
        })
        .catch(() => {
          if (!cancelled) {
            setResults([])
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsLoading(false)
          }
        })
    }, delay)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [comboOpen, query, branchFilter, specializationFilter])

  React.useEffect(() => {
    if (!comboOpen && !filterOpen) return
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setComboOpenState(false)
        setFilterOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [comboOpen, filterOpen, setComboOpenState])

  React.useEffect(() => {
    if (comboOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus())
    }
  }, [comboOpen])

  function selectOption(opt: ComboboxOption) {
    setSelectedCache(opt)
    onValueChange(opt.value)
    setComboOpenState(false)
  }

  function clearSelection() {
    setSelectedCache(null)
    onValueChange('')
    setComboOpenState(false)
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!comboOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        const target = e.target as HTMLElement
        if (target.dataset.role === 'combo-trigger') {
          e.preventDefault()
          if (!disabled) setComboOpenState(true)
        }
      }
      return
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      setComboOpenState(false)
      return
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlightedIndex((prev) => (options.length > 0 ? (prev + 1) % options.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlightedIndex((prev) =>
        options.length > 0 ? (prev - 1 + options.length) % options.length : 0
      )
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = options[highlightedIndex]
      if (target) selectOption(target)
    }
  }

  return (
    <div ref={containerRef} className={cn('relative', className)} onKeyDown={handleKeyDown}>
      <div className="flex items-stretch gap-1.5">
        <button
          id={id}
          type="button"
          data-role="combo-trigger"
          role="combobox"
          aria-expanded={comboOpen}
          aria-controls={listboxId}
          aria-label={ariaLabel}
          disabled={disabled}
          onClick={() => !disabled && setComboOpenState(!comboOpen)}
          className={cn(
            'flex min-h-10 min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 py-2 text-left text-sm shadow-2xs transition-colors',
            'hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            'disabled:cursor-not-allowed disabled:opacity-50',
            comboOpen && 'ring-2 ring-ring border-primary'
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
              <span className="text-muted-foreground">
                {activeFilterCount > 0 ? 'Click to browse filtered technicians...' : placeholder}
              </span>
            )}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {allowUnassigned && value && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear selected technician"
                onClick={(e) => {
                  e.stopPropagation()
                  clearSelection()
                }}
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            )}
            <ChevronsUpDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          disabled={disabled}
          aria-label="Filter technicians by hub or specialization"
          aria-expanded={filterOpen}
          onClick={() => {
            setComboOpen(false)
            setFilterOpen((prev) => !prev)
          }}
          className={cn(
            'relative inline-flex min-h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-muted-foreground shadow-2xs transition-colors',
            'hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            'disabled:cursor-not-allowed disabled:opacity-50',
            (filterOpen || activeFilterCount > 0) && 'border-primary bg-primary-tint/60 text-primary'
          )}
        >
          <Filter className="h-4 w-4" aria-hidden="true" />
          {activeFilterCount > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>

      {/* Filter Popover (Hub & Specialization) */}
      {filterOpen && (
        <div className="absolute right-0 z-50 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card p-3 shadow-lg space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">Filter Technicians</span>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setBranchFilter('')
                  setSpecializationFilter('')
                }}
                className="text-[11px] font-semibold text-primary hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor={`${id ?? 'tech'}-hub-filter`} className="block text-[11px] font-medium text-muted-foreground">
              Service Hub
            </label>
            <select
              id={`${id ?? 'tech'}-hub-filter`}
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="">All Hubs</option>
              {SERVICE_BRANCHES.map((branch) => (
                <option key={branch} value={branch}>
                  {branch}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor={`${id ?? 'tech'}-spec-filter`} className="block text-[11px] font-medium text-muted-foreground">
              Specialization
            </label>
            <select
              id={`${id ?? 'tech'}-spec-filter`}
              value={specializationFilter}
              onChange={(e) => setSpecializationFilter(e.target.value)}
              className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="">All Specializations</option>
              {APPLIANCE_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setFilterOpen(false)
                setComboOpenState(true)
              }}
              className="inline-flex h-8 items-center justify-center rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Search Technicians
            </button>
          </div>
        </div>
      )}

      {/* Searchable Combobox Dropdown */}
      {comboOpen && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-xl border border-border bg-card shadow-lg">
          <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-2.5 py-2">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setHighlightedIndex(0)
              }}
              placeholder="Type name, nickname, ID, or hub..."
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

          {activeFilterCount > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-primary-tint/30 px-2.5 py-1.5 text-[11px] text-primary">
              <span className="font-semibold">Filters:</span>
              {branchFilter && (
                <span className="rounded bg-card px-1.5 py-0.5 border border-border text-foreground">
                  {branchFilter}
                </span>
              )}
              {specializationFilter && (
                <span className="rounded bg-card px-1.5 py-0.5 border border-border text-foreground">
                  {specializationFilter}
                </span>
              )}
            </div>
          )}

          {allowUnassigned && value && (
            <button
              type="button"
              onClick={clearSelection}
              className="flex w-full items-center justify-between border-b border-border px-3 py-2 text-left text-xs font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            >
              <span>Leave unassigned (Queue)</span>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <ul id={listboxId} role="listbox" className="max-h-60 overflow-y-auto p-1 text-sm">
            {!hasSearchCriteria ? (
              <li className="px-3 py-5 text-center text-xs text-muted-foreground">
                Type a technician name/ID or pick a hub/specialization filter to search.
              </li>
            ) : isLoading && options.length === 0 ? (
              <li className="px-3 py-5 text-center text-xs text-muted-foreground">
                Searching technicians...
              </li>
            ) : options.length === 0 ? (
              <li className="px-3 py-5 text-center text-xs text-muted-foreground">
                No matching active technicians found.
              </li>
            ) : (
              options.map((opt, index) => {
                const isSelected = opt.value === value
                const isHighlighted = index === highlightedIndex
                return (
                  <li
                    key={opt.value}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onClick={() => selectOption(opt)}
                    className={cn(
                      'flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors',
                      isHighlighted && 'bg-muted/80',
                      isSelected && 'bg-primary-tint/60 text-primary'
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
