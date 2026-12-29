import type { BriefWindowParam, OperatingWindow } from './types'

const MANILA_HOUR = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  hour: 'numeric',
  hourCycle: 'h23',
})

export interface WindowMeta {
  window: OperatingWindow
  label: string
  shortLabel: string
  focusQuestion: string
  quickPrompts: Array<{ label: string; prompt: string }>
}

export const OPERATING_WINDOWS: readonly OperatingWindow[] = [
  'pre_open',
  'mid_service',
  'slow_afternoon',
  'day_close',
  'weekly_growth',
] as const

export const WINDOW_META: Readonly<Record<OperatingWindow, WindowMeta>> = {
  pre_open: {
    window: 'pre_open',
    label: 'Pre-Open Prep',
    shortLabel: 'Pre-Open',
    focusQuestion: 'Stockouts, prep readiness, and bills due before service starts.',
    quickPrompts: [
      { label: 'Low stock check', prompt: 'What stock is running low or out right now?' },
      { label: 'Yesterday recap', prompt: 'How were sales yesterday and what sold best?' },
      { label: 'Bills & expenses', prompt: 'Suggest how to trim costs or improve slow-hour sales today.' },
    ],
  },
  mid_service: {
    window: 'mid_service',
    label: 'Service Pulse',
    shortLabel: 'Service',
    focusQuestion: 'Live order queue, today’s sales pace, and out-of-stock risks.',
    quickPrompts: [
      { label: 'Top sellers', prompt: 'What sold best today?' },
      { label: 'Orders waiting', prompt: 'How many orders are waiting right now?' },
      { label: 'Low stock', prompt: 'What stock is running low right now?' },
    ],
  },
  slow_afternoon: {
    window: 'slow_afternoon',
    label: 'Merienda Lull',
    shortLabel: 'Merienda',
    focusQuestion: 'Afternoon combos, slow-hour offers, and winning back regulars.',
    quickPrompts: [
      { label: 'Merienda combo', prompt: 'Give me combo and upsell ideas from real orders.' },
      { label: 'Win back regulars', prompt: 'Suggest a promo to bring back customers who stopped coming.' },
      { label: 'Today’s sales', prompt: 'How were sales today compared to yesterday?' },
    ],
  },
  day_close: {
    window: 'day_close',
    label: 'Day-Close Wrap',
    shortLabel: 'Day-Close',
    focusQuestion: 'Shift reconciliation, cancellations, and closing performance.',
    quickPrompts: [
      { label: 'Today summary', prompt: 'How were sales today and what sold best?' },
      { label: 'Staff check', prompt: 'How is my staff doing today?' },
      { label: 'Restock tomorrow', prompt: 'What stock is running low for tomorrow?' },
    ],
  },
  weekly_growth: {
    window: 'weekly_growth',
    label: 'Weekly Growth',
    shortLabel: 'Growth',
    focusQuestion: 'Combos, slow-hour promos, menu winners, and customer retention.',
    quickPrompts: [
      { label: 'Bundle ideas', prompt: 'Give me combo and upsell ideas from real orders.' },
      { label: 'Slow dishes', prompt: 'Which dishes are not selling this month?' },
      { label: 'Win back regulars', prompt: 'Suggest a promo to bring back customers who stopped coming.' },
    ],
  },
}

/**
 * Resolve the active F&B operating window using Asia/Manila wall-clock time
 * when `requested` is `'auto'`, or honor an explicit window tab.
 */
export function resolveOperatingWindow(now: Date, requested: BriefWindowParam = 'auto'): OperatingWindow {
  if (requested !== 'auto') return requested
  const hour = Number(MANILA_HOUR.format(now))
  if (hour >= 5 && hour < 11) return 'pre_open'
  if (hour >= 14 && hour < 17) return 'slow_afternoon'
  if (hour >= 11 && hour < 20) return 'mid_service'
  return 'day_close'
}

export function parseBriefWindowParam(raw: string | null | undefined): BriefWindowParam {
  if (
    raw === 'pre_open' ||
    raw === 'mid_service' ||
    raw === 'slow_afternoon' ||
    raw === 'day_close' ||
    raw === 'weekly_growth'
  ) {
    return raw
  }
  return 'auto'
}
