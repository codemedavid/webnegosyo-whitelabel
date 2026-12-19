'use client'

import {
  PICKER_MAX_DAYS,
  PICKER_PRESETS,
  PICKER_PRESET_LABELS,
  namePickedDays,
  stepPickerPeriod,
  type PickerPeriod,
  type PickerPresetKey,
} from '@/lib/date-picker/picker-period'
import { DateRangePicker } from './date-range-picker'

const PRESET_OPTIONS = PICKER_PRESETS.map((key) => ({ key, label: PICKER_PRESET_LABELS[key] }))

/**
 * The date picker for a server page that resolved its period with
 * `resolvePickerPeriod`: the business-day presets, the stepper and the URL
 * params, from plain data a server component can pass.
 */
export function PeriodPicker({
  period,
  defaultPreset,
  maxDays = PICKER_MAX_DAYS,
  dropParams,
  showStepper = true,
  testId,
  className,
}: {
  period: Pick<PickerPeriod, 'preset' | 'from' | 'to' | 'today'>
  defaultPreset: PickerPresetKey
  maxDays?: number
  dropParams?: readonly string[]
  showStepper?: boolean
  testId?: string
  className?: string
}) {
  return (
    <DateRangePicker
      presets={PRESET_OPTIONS}
      preset={period.preset}
      from={period.from}
      to={period.to}
      today={period.today}
      defaultPreset={defaultPreset}
      maxDays={maxDays}
      dropParams={dropParams}
      step={
        showStepper
          ? { earlier: stepPickerPeriod(period, -1), later: stepPickerPeriod(period, 1) }
          : null
      }
      nameRange={(from, to) => namePickedDays(from, to, period.today)}
      panelAlign="end"
      testId={testId}
      className={className}
    />
  )
}
