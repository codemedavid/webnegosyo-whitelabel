'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  addDays,
  daysBetween,
  rangeLabel,
  shiftMonth,
  weekdayMonthDay,
} from '@/lib/date-picker/picker-period'
import { calendarWeeks, monthTitle, pickDay, spanDays, type DaySelection } from './calendar-model'
import { browserNavigateDeps, navigateWithRetry } from './navigate-with-retry'

/**
 * The date picker from the Staff management design: a preset button, a
 * stepper that shows the days, and a panel with the presets on the left and a
 * calendar on the right where any day or range can be picked.
 *
 * - Picking a preset applies at once. A custom pick applies on "Apply".
 * - Days after today can't be picked, and a range can't run past `maxDays`.
 * - Navigates by URL (`period`, `from`, `to`), keeping the page's other
 *   params except `dropParams`, so a report can be shared on the same days.
 *   `onPick` replaces the navigation for a page that builds its own URLs.
 * - Below 768px the panel is a bottom sheet with one month.
 */

export interface PickerPresetOption {
  key: string
  label: string
}

export interface PickedQuery {
  preset: string
  from: string | null
  to: string | null
}

export interface DateRangePickerProps {
  presets: readonly PickerPresetOption[]
  /** The preset shown now ('custom' for a picked range). */
  preset: string
  /** The days shown now (resolved, also for a preset). */
  from: string
  to: string
  /** The business day running now. */
  today: string
  /** The page's default preset: left out of the URL. */
  defaultPreset: string
  maxDays: number
  /** Business days before this can't be picked. */
  earliest?: string | null
  /** Params to drop when the dates change (a selected row that may not be in the new range). */
  dropParams?: readonly string[]
  /** The earlier and later periods, for the stepper. Leave out to hide it. */
  step?: { earlier: PickedQuery | null; later: PickedQuery | null } | null
  /** Replaces URL navigation. */
  onPick?: (query: PickedQuery) => void
  /** Names a picked range as a preset when it is one (e.g. one day = Today). */
  nameRange?: (from: string, to: string) => string
  /** Which edge the desktop panel lines up with: 'end' for a picker at the right of a header. */
  panelAlign?: 'start' | 'end'
  className?: string
  testId?: string
}

function useHrefFor(defaultPreset: string, dropParams: readonly string[]) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  return (query: PickedQuery) => {
    const params = new URLSearchParams(searchParams?.toString() ?? '')
    for (const key of ['period', 'from', 'to', ...dropParams]) params.delete(key)
    if (query.preset !== defaultPreset) params.set('period', query.preset)
    if (query.preset === 'custom' && query.from && query.to) {
      params.set('from', query.from)
      params.set('to', query.to)
    }
    const text = params.toString()
    return `${pathname}${text ? `?${text}` : ''}`
  }
}

const STEP_BUTTON =
  'grid size-10 place-items-center text-wn-ink outline-none hover:bg-wn-sand/70 focus-visible:ring-2 focus-visible:ring-wn-ink disabled:cursor-not-allowed disabled:opacity-30'

export function DateRangePicker({
  presets,
  preset,
  from,
  to,
  today,
  defaultPreset,
  maxDays,
  earliest = null,
  dropParams = [],
  step = null,
  onPick,
  nameRange,
  panelAlign = 'start',
  className,
  testId = 'date-range-picker',
}: DateRangePickerProps) {
  const router = useRouter()
  const hrefFor = useHrefFor(defaultPreset, dropParams)
  const [isOpen, setIsOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const go = (query: PickedQuery) => {
    setIsOpen(false)
    if (onPick) onPick(query)
    else void navigateWithRetry(hrefFor(query), browserNavigateDeps((href) => router.push(href, { scroll: false })))
  }

  useEffect(() => {
    if (!isOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false)
    }
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setIsOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [isOpen])

  const presetLabel = presets.find((option) => option.key === preset)?.label ?? 'Custom'
  const shown = rangeLabel(from, to)

  return (
    <div ref={rootRef} className={cn('relative flex flex-wrap items-center gap-2', className)} data-testid={testId}>
      <button
        type="button"
        onClick={() => setIsOpen((value) => !value)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className="inline-flex min-h-10 items-center gap-2 rounded-[10px] bg-white px-3.5 text-[14px] font-bold text-wn-ink ring-1 ring-border outline-none hover:ring-wn-ink focus-visible:ring-2 focus-visible:ring-wn-ink"
        data-testid={`${testId}-button`}
      >
        <CalendarDays className="size-[18px]" aria-hidden />
        {presetLabel}
        <ChevronDown className="size-4 text-wn-stone" aria-hidden />
      </button>
      {step ? (
        <div className="flex min-h-10 items-center overflow-hidden rounded-[10px] bg-white ring-1 ring-border">
          <StepLink query={step.earlier} href={step.earlier ? hrefFor(step.earlier) : null} onPick={onPick ? go : undefined} label="Earlier days">
            <ChevronLeft className="size-[18px]" aria-hidden />
          </StepLink>
          <span className="whitespace-nowrap px-1 text-[14px] font-semibold tabular-nums text-wn-ink" data-testid={`${testId}-range`}>
            {shown}
          </span>
          <StepLink query={step.later} href={step.later ? hrefFor(step.later) : null} onPick={onPick ? go : undefined} label="Later days">
            <ChevronRight className="size-[18px]" aria-hidden />
          </StepLink>
        </div>
      ) : (
        <span className="text-[14px] font-semibold tabular-nums text-wn-stone" data-testid={`${testId}-range`}>
          {shown}
        </span>
      )}
      {isOpen && (
        <PickerPanel
          presets={presets}
          preset={preset}
          from={from}
          to={to}
          today={today}
          maxDays={maxDays}
          earliest={earliest}
          onPreset={(key) => go({ preset: key, from: null, to: null })}
          onApply={(pickedFrom, pickedTo) => {
            const named = nameRange?.(pickedFrom, pickedTo) ?? 'custom'
            go(named === 'custom' ? { preset: 'custom', from: pickedFrom, to: pickedTo } : { preset: named, from: null, to: null })
          }}
          onClose={() => setIsOpen(false)}
          align={panelAlign}
          testId={testId}
        />
      )}
    </div>
  )
}

function StepLink({
  query,
  href,
  onPick,
  label,
  children,
}: {
  query: PickedQuery | null
  href: string | null
  onPick?: (query: PickedQuery) => void
  label: string
  children: React.ReactNode
}) {
  if (!query || !href) {
    return (
      <button type="button" disabled className={STEP_BUTTON} aria-label={label}>
        {children}
      </button>
    )
  }
  if (onPick) {
    return (
      <button type="button" onClick={() => onPick(query)} className={STEP_BUTTON} aria-label={label}>
        {children}
      </button>
    )
  }
  return (
    <Link href={href} scroll={false} className={STEP_BUTTON} aria-label={label}>
      {children}
    </Link>
  )
}

interface PickerPanelProps {
  presets: readonly PickerPresetOption[]
  preset: string
  from: string
  to: string
  today: string
  maxDays: number
  earliest: string | null
  onPreset: (key: string) => void
  onApply: (from: string, to: string) => void
  onClose: () => void
  align: 'start' | 'end'
  testId: string
}

function PickerPanel({ presets, preset, from, to, today, maxDays, earliest, onPreset, onApply, onClose, align, testId }: PickerPanelProps) {
  const [selection, setSelection] = useState<DaySelection>({ from, to: from === to ? null : to, editing: 'from' })
  const [isCustom, setIsCustom] = useState(preset === 'custom')
  // The right-hand month: the month of the last day picked.
  const [viewMonth, setViewMonth] = useState(`${to.slice(0, 7)}-01`)
  const leftMonth = shiftMonth(viewMonth, -1)
  const latestMonth = `${today.slice(0, 7)}-01`

  const choose = (day: string) => {
    setIsCustom(true)
    setSelection((current) => pickDay(current, day))
  }
  const pickedTo = selection.to ?? selection.from
  const dayCount = selection.from ? daysBetween(selection.from, pickedTo ?? selection.from) : 0
  const canApply = isCustom && selection.from !== null

  const months = useMemo(() => [leftMonth, viewMonth], [leftMonth, viewMonth])

  return (
    <>
      <div className="fixed inset-0 z-40 bg-wn-ink/40 md:hidden" aria-hidden onClick={onClose} />
      <div
        role="dialog"
        aria-label="Pick dates"
        data-testid={`${testId}-panel`}
        className={cn(
          'fixed inset-x-0 bottom-0 z-50 max-h-[92dvh] overflow-y-auto rounded-t-2xl bg-white pb-4 shadow-2xl md:absolute md:inset-x-auto md:bottom-auto md:top-[calc(100%+8px)] md:flex md:w-[760px] md:max-w-[calc(100vw-2rem)] md:overflow-visible md:rounded-2xl md:pb-0 md:ring-1 md:ring-border',
          align === 'end' ? 'md:right-0' : 'md:left-0',
        )}
      >
        <div className="flex items-center px-4 pt-3 md:hidden">
          <h2 className="flex-1 text-[17px] font-bold text-wn-ink">Dates</h2>
          <button type="button" onClick={onClose} className="grid size-11 place-items-center rounded-full" aria-label="Close">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="flex flex-wrap gap-2 px-4 pb-3 pt-1 md:w-[176px] md:flex-none md:flex-col md:flex-nowrap md:gap-0.5 md:border-r md:border-border md:px-2 md:py-2.5">
          {presets.map((option) => {
            const isOn = !isCustom && option.key === preset
            return (
              <button
                key={option.key}
                type="button"
                onClick={() => onPreset(option.key)}
                aria-pressed={isOn}
                className={cn(
                  'min-h-9 whitespace-nowrap rounded-full px-3.5 text-left text-[14px] font-semibold ring-1 ring-border outline-none focus-visible:ring-2 focus-visible:ring-wn-ink md:rounded-lg md:px-3 md:ring-0',
                  isOn ? 'bg-wn-ink text-white md:bg-wn-coral-wash md:font-bold md:text-wn-coral-deep' : 'bg-white text-wn-ink hover:bg-wn-sand',
                )}
              >
                {option.label}
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => {
              setIsCustom(true)
              setSelection((current) => ({ ...current, editing: 'from' }))
            }}
            aria-pressed={isCustom}
            className={cn(
              'min-h-9 whitespace-nowrap rounded-full px-3.5 text-left text-[14px] font-semibold ring-1 ring-border outline-none focus-visible:ring-2 focus-visible:ring-wn-ink md:rounded-lg md:px-3 md:ring-0',
              isCustom ? 'bg-wn-ink text-white md:bg-wn-coral-wash md:font-bold md:text-wn-coral-deep' : 'bg-white text-wn-ink hover:bg-wn-sand',
            )}
          >
            Custom
          </button>
        </div>
        <div className="flex flex-1 flex-col gap-3 px-4 md:py-4">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
            <FieldButton
              label="From"
              value={selection.from ? weekdayMonthDay(selection.from) : 'Pick a day'}
              isActive={isCustom && selection.editing === 'from'}
              onClick={() => {
                setIsCustom(true)
                setSelection((current) => ({ ...current, editing: 'from' }))
              }}
              testId={`${testId}-from`}
            />
            <span className="text-wn-stone" aria-hidden>→</span>
            <FieldButton
              label="To"
              value={selection.to ? weekdayMonthDay(selection.to) : selection.editing === 'to' ? 'Tap the last day' : 'Same day'}
              isActive={isCustom && selection.editing === 'to'}
              onClick={() => {
                if (!selection.from) return
                setIsCustom(true)
                setSelection((current) => ({ ...current, editing: 'to' }))
              }}
              testId={`${testId}-to`}
            />
          </div>
          <div className="flex items-start gap-1">
            <button
              type="button"
              onClick={() => setViewMonth(shiftMonth(viewMonth, -1))}
              disabled={earliest !== null && leftMonth <= `${earliest.slice(0, 7)}-01`}
              className="grid size-10 shrink-0 place-items-center rounded-full outline-none hover:bg-wn-sand focus-visible:ring-2 focus-visible:ring-wn-ink disabled:opacity-30"
              aria-label="Earlier months"
            >
              <ChevronLeft className="size-[18px]" aria-hidden />
            </button>
            <div className="flex flex-1 gap-5">
              {months.map((month, index) => (
                <MonthGrid
                  key={month}
                  month={month}
                  selection={selection}
                  today={today}
                  maxDays={maxDays}
                  earliest={earliest}
                  onPick={choose}
                  className={index === 0 ? 'hidden md:block' : undefined}
                  testId={testId}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setViewMonth(shiftMonth(viewMonth, 1))}
              disabled={viewMonth >= latestMonth}
              className="grid size-10 shrink-0 place-items-center rounded-full outline-none hover:bg-wn-sand focus-visible:ring-2 focus-visible:ring-wn-ink disabled:opacity-30"
              aria-label="Later months"
            >
              <ChevronRight className="size-[18px]" aria-hidden />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 md:pb-4">
            <span className="flex-1 text-[13px] text-wn-stone tabular-nums">
              {dayCount === 1 ? '1 day' : `${dayCount} days`} · up to {maxDays} days at a time
            </span>
            <button
              type="button"
              onClick={onClose}
              className="hidden min-h-10 rounded-[10px] bg-white px-4 text-[14px] font-bold text-wn-ink ring-1 ring-border md:inline-flex md:items-center"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canApply}
              onClick={() => selection.from && onApply(selection.from, pickedTo ?? selection.from)}
              className="min-h-11 w-full rounded-[10px] bg-wn-coral px-5 text-[15px] font-bold text-white outline-none focus-visible:ring-2 focus-visible:ring-wn-ink disabled:opacity-40 md:min-h-10 md:w-auto"
              data-testid={`${testId}-apply`}
            >
              {selection.from ? `Show ${rangeLabel(selection.from, pickedTo ?? selection.from)}` : 'Apply'}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

function FieldButton({
  label,
  value,
  isActive,
  onClick,
  testId,
}: {
  label: string
  value: string
  isActive: boolean
  onClick: () => void
  testId: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={cn(
        'min-h-[52px] overflow-hidden whitespace-nowrap rounded-[10px] px-3 text-left text-[15px] font-bold text-wn-ink outline-none',
        isActive ? 'ring-2 ring-wn-coral' : 'ring-1 ring-border',
      )}
    >
      <span className="block text-[11px] font-semibold text-wn-stone">{label}</span>
      {value}
    </button>
  )
}

function MonthGrid({
  month,
  selection,
  today,
  maxDays,
  earliest,
  onPick,
  className,
  testId,
}: {
  month: string
  selection: DaySelection
  today: string
  maxDays: number
  earliest: string | null
  onPick: (day: string) => void
  className?: string
  testId: string
}) {
  const weeks = calendarWeeks(month)
  const low = selection.from
  const high = selection.to ?? selection.from
  return (
    <div className={cn('min-w-0 flex-1', className)}>
      <p className="h-8 text-center text-[15px] font-bold leading-8 text-wn-ink">{monthTitle(month)}</p>
      <div className="grid grid-cols-7" role="grid" aria-label={monthTitle(month)}>
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((letter, index) => (
          <span key={index} className="h-7 text-center text-[12px] font-semibold leading-7 text-wn-stone" aria-hidden>
            {letter}
          </span>
        ))}
        {weeks.flat().map((day, index) => {
          if (day === null) return <span key={`blank-${index}`} />
          const isTooLong = selection.editing === 'to' && selection.from !== null && spanDays(selection.from, day) > maxDays
          const isDisabled = day > today || (earliest !== null && day < earliest) || isTooLong
          const isInRange = low !== null && high !== null && high > low && day >= low && day <= high
          const isEnd = day === selection.from || day === selection.to
          const column = index % 7
          return (
            <button
              key={day}
              type="button"
              disabled={isDisabled}
              onClick={() => onPick(day)}
              aria-label={weekdayMonthDay(day)}
              aria-pressed={isEnd}
              data-testid={`${testId}-day-${day}`}
              className={cn(
                'flex h-[42px] items-center justify-center outline-none disabled:cursor-default disabled:text-wn-stone/50',
                isInRange && 'bg-wn-coral-wash font-semibold text-wn-coral-deep',
                isInRange && (day === low || column === 0 || day.endsWith('-01')) && 'rounded-l-full',
                isInRange && (day === high || column === 6 || addDays(day, 1).endsWith('-01')) && 'rounded-r-full',
              )}
            >
              <span
                className={cn(
                  'flex size-[38px] items-center justify-center rounded-full text-[15px]',
                  isEnd && 'bg-wn-coral font-bold text-white',
                  !isEnd && day === today && 'ring-[1.5px] ring-inset ring-wn-ink',
                  !isEnd && !isDisabled && 'hover:bg-wn-sand',
                )}
              >
                {Number(day.slice(8, 10))}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
