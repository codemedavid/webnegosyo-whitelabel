'use client'

import { useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { DateRangePicker } from '@/components/admin/date-range-picker/date-range-picker'
import { browserNavigateDeps, navigateWithRetry } from '@/components/admin/date-range-picker/navigate-with-retry'
import { namePickedDays } from '@/lib/date-picker/picker-period'
import { BranchSelect, CompareSwitch, LockedBranchChip, type FilterOption } from './filter-controls'

/** The preset whose dates come from `from`/`to`. */
export const CUSTOM_PRESET = 'custom'

export interface ReportFilterValue {
  preset: string
  from: string | null
  to: string | null
  branch: string | null
  compare: boolean
}

export interface ReportFilterBarProps {
  presets: FilterOption[]
  value: ReportFilterValue
  /** The days the period covers now (resolved, also for a preset). */
  days: { from: string; to: string }
  /** The page's default preset (left out of the URL). */
  defaultPreset?: string
  /** null/undefined = no branch chip (single-branch store). Include an Unassigned option if wanted. */
  branches?: FilterOption[] | null
  /** Branch accounts: a locked chip instead of a picker. */
  isBranchLocked?: boolean
  lockedBranchLabel?: string
  /** All filter state lives in the URL: this turns the next state into an href. */
  buildHref: (next: ReportFilterValue) => string
  /** Longest custom range, inclusive. */
  maxDays: number
  /** Store-local today, YYYY-MM-DD. */
  today: string
  /** The page's default Compare state; only a change from it counts in "Filters · N". */
  defaultCompare?: boolean
  /** false = no Compare switch (an export never compares periods). */
  hasCompare?: boolean
  className?: string
}

interface FiltersSheetProps {
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  children: ReactNode
}

/** Below 640px the filters live here (Radix Dialog: focus trapped, restored on close). */
function FiltersSheet({ isOpen, onOpenChange, children }: FiltersSheetProps) {
  return (
    <Sheet open={isOpen} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[85vh] overflow-y-auto rounded-t-2xl data-[state=closed]:duration-200 data-[state=open]:duration-200 motion-reduce:animate-none"
      >
        <SheetHeader className="pb-0">
          <SheetTitle>Filters</SheetTitle>
          <SheetDescription>Changes apply as you make them.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-5 px-4 pb-2">{children}</div>
        <div className="px-4 pb-4">
          <SheetClose asChild>
            <Button type="button" variant="outline" className="h-11 w-full">
              Done
            </Button>
          </SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  )
}

type ControlsLayout = 'inline' | 'stacked'

interface FilterControlsProps {
  layout: ControlsLayout
  value: ReportFilterValue
  /** The branches to pick from, or null when there is no picker. */
  branchPicker: FilterOption[] | null | undefined
  isBranchLocked: boolean
  lockedBranchLabel?: string
  onBranch: (branch: string | null) => void
  onCompare: (compare: boolean) => void
  hasCompare: boolean
}

/** Branch and Compare: one row on desktop, stacked in the sheet. */
function FilterControls({
  layout,
  value,
  branchPicker,
  isBranchLocked,
  lockedBranchLabel,
  onBranch,
  onCompare,
  hasCompare,
}: FilterControlsProps) {
  return (
    <>
      {isBranchLocked && <LockedBranchChip label={lockedBranchLabel} />}
      {!isBranchLocked && branchPicker && (
        <BranchSelect
          branches={branchPicker}
          value={value.branch}
          onChange={onBranch}
          hasVisibleLabel={layout === 'stacked'}
        />
      )}
      {hasCompare && <CompareSwitch isOn={value.compare} onChange={onCompare} />}
    </>
  )
}

/**
 * The shared report filter bar (plan §3.3). Desktop: the date picker (presets
 * plus any day or range on a calendar), branch, Compare in one row. Below
 * 640px: `[This week ▾] [Filters · N]`, branch and Compare in a bottom sheet;
 * the date picker opens its own sheet.
 */
export function ReportFilterBar({
  presets,
  value,
  days,
  defaultPreset = 'this_week',
  branches,
  isBranchLocked = false,
  lockedBranchLabel,
  buildHref,
  maxDays,
  today,
  defaultCompare = true,
  hasCompare = true,
  className,
}: ReportFilterBarProps) {
  const router = useRouter()
  const [isSheetOpen, setIsSheetOpen] = useState(false)

  // Through the picker's check-and-retry, so a pick made right after the page
  // opens is never dropped (QA saw 5 of 6 quick picks lost on Sales).
  const go = (next: ReportFilterValue) =>
    void navigateWithRetry(buildHref(next), browserNavigateDeps((href) => router.push(href, { scroll: false })))
  const hasBranchPicker = !isBranchLocked && Array.isArray(branches) && branches.length > 0
  const activeCount = (hasBranchPicker && value.branch ? 1 : 0) + (hasCompare && value.compare !== defaultCompare ? 1 : 0)
  const pickerPresets = presets
    .filter((preset) => preset.value !== CUSTOM_PRESET)
    .map((preset) => ({ key: preset.value, label: preset.label }))
  const hasCompareOrBranch = hasCompare || isBranchLocked || hasBranchPicker

  const controls = (layout: ControlsLayout) => (
    <FilterControls
      layout={layout}
      value={value}
      branchPicker={hasBranchPicker ? branches : null}
      isBranchLocked={isBranchLocked}
      lockedBranchLabel={lockedBranchLabel}
      onBranch={(branch) => go({ ...value, branch })}
      onCompare={(compare) => go({ ...value, compare })}
      hasCompare={hasCompare}
    />
  )

  return (
    <div role="group" aria-label="Report filters" className={cn('flex flex-wrap items-center gap-2', className)}>
      <DateRangePicker
        presets={pickerPresets}
        preset={value.preset}
        from={days.from}
        to={days.to}
        today={today}
        defaultPreset={defaultPreset}
        maxDays={maxDays}
        onPick={(picked) => go({ ...value, preset: picked.preset, from: picked.from, to: picked.to })}
        nameRange={(from, to) => {
          const named = namePickedDays(from, to, today)
          return pickerPresets.some((preset) => preset.key === named) ? named : CUSTOM_PRESET
        }}
        testId="report-period"
      />
      <div data-testid="report-filters-inline" className="hidden flex-wrap items-center gap-2 sm:flex">
        {controls('inline')}
      </div>
      {hasCompareOrBranch && (
        <Button
          type="button"
          variant="outline"
          onClick={() => setIsSheetOpen(true)}
          className="h-11 bg-white font-semibold sm:hidden"
        >
          <SlidersHorizontal aria-hidden />
          {activeCount > 0 ? `Filters · ${activeCount}` : 'Filters'}
        </Button>
      )}
      <FiltersSheet isOpen={isSheetOpen} onOpenChange={setIsSheetOpen}>
        {controls('stacked')}
      </FiltersSheet>
    </div>
  )
}
