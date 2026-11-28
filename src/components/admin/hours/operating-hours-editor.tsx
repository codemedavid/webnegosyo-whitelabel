'use client'

import { Copy } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { DayHours, OperatingHours } from '@/lib/operating-hours'

// Monday-first display order (Sunday last) — the keys still map to Date.getDay().
export const OPERATING_DAY_LABELS: { key: string; label: string }[] = [
  { key: '1', label: 'Monday' },
  { key: '2', label: 'Tuesday' },
  { key: '3', label: 'Wednesday' },
  { key: '4', label: 'Thursday' },
  { key: '5', label: 'Friday' },
  { key: '6', label: 'Saturday' },
  { key: '0', label: 'Sunday' },
]

const FALLBACK_DAY: DayHours = { closed: false, open: '09:00', close: '21:00' }

interface OperatingHoursEditorProps {
  hours: OperatingHours
  onChange: (next: OperatingHours) => void
  /** Prefix for input labels, so two editors on one page stay distinguishable. */
  labelPrefix?: string
  /** Called after "Copy Monday to all" so the caller can confirm it. */
  onCopiedMonday?: () => void
}

/**
 * The week grid: a switch per day plus opening and closing time. Shared by the
 * store Hours page and each branch's settings, so both edit the same shape.
 */
export function OperatingHoursEditor({ hours, onChange, labelPrefix = '', onCopiedMonday }: OperatingHoursEditorProps) {
  // Immutable update — never mutate the existing hours object.
  const updateDay = (key: string, patch: Partial<DayHours>) => {
    onChange({ ...hours, [key]: { ...(hours[key] ?? FALLBACK_DAY), ...patch } })
  }

  const copyMondayToAll = () => {
    const monday = hours['1']
    if (!monday) return
    const next: OperatingHours = { ...hours }
    for (const { key } of OPERATING_DAY_LABELS) next[key] = { ...monday }
    onChange(next)
    onCopiedMonday?.()
  }

  return (
    <div className="space-y-3">
      {OPERATING_DAY_LABELS.map(({ key, label }) => {
        const day = hours[key] ?? FALLBACK_DAY
        const name = `${labelPrefix}${label}`
        return (
          <div key={key} className="flex flex-wrap items-center gap-3 border-b pb-3 last:border-b-0 last:pb-0">
            <div className="w-28 font-medium">{label}</div>
            <div className="flex items-center gap-2">
              <Switch
                checked={!day.closed}
                onCheckedChange={(open) => updateDay(key, { closed: !open })}
                aria-label={`${name} open`}
              />
              <span className="w-14 text-sm text-muted-foreground">{day.closed ? 'Closed' : 'Open'}</span>
            </div>
            {!day.closed && (
              <div className="flex items-center gap-2">
                <Input
                  type="time"
                  value={day.open}
                  onChange={(e) => updateDay(key, { open: e.target.value })}
                  className="w-32"
                  aria-label={`${name} opening time`}
                />
                <span className="text-muted-foreground">to</span>
                <Input
                  type="time"
                  value={day.close}
                  onChange={(e) => updateDay(key, { close: e.target.value })}
                  className="w-32"
                  aria-label={`${name} closing time`}
                />
              </div>
            )}
          </div>
        )
      })}
      <Button type="button" variant="outline" size="sm" onClick={copyMondayToAll}>
        <Copy className="mr-2 h-4 w-4" /> Copy Monday to all
      </Button>
    </div>
  )
}
