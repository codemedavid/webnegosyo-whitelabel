/**
 * Which opening hours apply to a branch, and whether the storefront is open.
 *
 * A branch either keeps "Same as store hours" (`outlets.operating_hours` NULL,
 * the default — nothing changes for a store that never touches it) or carries
 * its own week. Whether being closed BLOCKS orders stays the store's one switch
 * (`tenants.enforce_operating_hours`); pre-launch stays the store's too.
 *
 * Every surface that decides "open or closed" asks here, so the storefront
 * banner, the checkout block, the picker card and the server guard can never
 * disagree about a branch.
 */

import { normalizeOperatingHours, parseHHMM, type OperatingHours } from '@/lib/operating-hours'
import {
  ALWAYS_OPEN_STATUS,
  getStoreOpenStatus,
  type StoreHoursSource,
  type StoreOpenStatus,
} from '@/lib/store-open-status'

/** The branch columns this module reads. */
export interface BranchHoursFields {
  /**
   * Optional so a narrowed selection type (`SelectableOutlet`) is accepted: the
   * storefront's branch rows are read with `OUTLET_SELECT`, hours included.
   */
  id?: string
  operating_hours?: unknown
  timezone?: string | null
}

/** True when the branch has a usable week of its own (not "Same as store"). */
export function hasOwnBranchHours(outlet: BranchHoursFields | null | undefined): boolean {
  return normalizeOperatingHours(outlet?.operating_hours ?? null) !== null
}

/**
 * The hours source for one branch: its own week (in its own timezone, else the
 * store's) or, without one, the store's week and timezone. No branch = the
 * store, exactly as before branches had hours.
 */
export function branchHoursSource(
  store: StoreHoursSource | null | undefined,
  outlet: BranchHoursFields | null | undefined,
): StoreHoursSource {
  const base: StoreHoursSource = {
    operating_hours: store?.operating_hours ?? null,
    timezone: store?.timezone ?? null,
    enforce_operating_hours: store?.enforce_operating_hours ?? null,
    is_prelaunch: store?.is_prelaunch ?? null,
  }
  if (!outlet || !hasOwnBranchHours(outlet)) return base
  const ownTimezone = typeof outlet.timezone === 'string' && outlet.timezone.trim() !== '' ? outlet.timezone : null
  return {
    ...base,
    operating_hours: outlet.operating_hours,
    timezone: ownTimezone ?? base.timezone,
  }
}

/**
 * Every hours source the storefront must consider right now.
 *
 * - A branch is chosen → only that branch.
 * - No branch yet → the store, plus every listed branch with its own hours:
 *   the customer can still pick one of those, so the menu must not read
 *   "closed" while a branch is serving. Branches on "Same as store" add
 *   nothing the store does not already say.
 */
export function storefrontHoursSources(input: {
  store: StoreHoursSource | null | undefined
  selectedOutlet?: BranchHoursFields | null
  outlets?: readonly BranchHoursFields[] | null
}): StoreHoursSource[] {
  if (input.selectedOutlet) return [branchHoursSource(input.store, input.selectedOutlet)]
  const own = (input.outlets ?? []).filter(hasOwnBranchHours).map((outlet) => branchHoursSource(input.store, outlet))
  return [branchHoursSource(input.store, null), ...own]
}

/**
 * Open when ANY candidate is open (the first open one supplies "Closes …");
 * blocked only when all are, reporting the store's own answer first.
 */
export function getCombinedOpenStatus(sources: readonly StoreHoursSource[], now: Date): StoreOpenStatus {
  if (sources.length === 0) return ALWAYS_OPEN_STATUS
  const statuses = sources.map((source) => getStoreOpenStatus(source, now))
  return statuses.find((status) => !status.isOrderingBlocked) ?? statuses[0]
}

const DAY_KEYS = ['0', '1', '2', '3', '4', '5', '6'] as const

/** Raised for branch hours a merchant can fix; safe to show verbatim. */
export class BranchHoursValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BranchHoursValidationError'
  }
}

/**
 * Validate a branch week before it is stored. `null` = "Same as store hours".
 * Strict where `normalizeOperatingHours` is forgiving: a save must never
 * quietly turn a typo into the 08:00–22:00 default.
 */
export function validateBranchHours(raw: unknown): OperatingHours | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new BranchHoursValidationError('Opening hours are not valid.')
  const source = raw as Record<string, unknown>
  for (const key of Object.keys(source)) {
    if (!(DAY_KEYS as readonly string[]).includes(key)) throw new BranchHoursValidationError('Opening hours are not valid.')
  }
  const out: OperatingHours = {}
  for (const key of DAY_KEYS) {
    const value = source[key]
    if (value === undefined) continue
    if (!value || typeof value !== 'object') throw new BranchHoursValidationError('Opening hours are not valid.')
    const day = value as Record<string, unknown>
    const closed = day.closed === true
    const open = typeof day.open === 'string' ? day.open.trim() : ''
    const close = typeof day.close === 'string' ? day.close.trim() : ''
    const openMinutes = parseHHMM(open)
    const closeMinutes = parseHHMM(close)
    if (!closed) {
      if (openMinutes === null || closeMinutes === null) {
        throw new BranchHoursValidationError('Each open day needs an opening and a closing time.')
      }
      if (openMinutes === closeMinutes) {
        throw new BranchHoursValidationError('Opening and closing time cannot be the same.')
      }
    }
    out[key] = {
      closed,
      open: openMinutes === null ? '09:00' : open.padStart(5, '0'),
      close: closeMinutes === null ? '21:00' : close.padStart(5, '0'),
    }
  }
  if (Object.keys(out).length === 0) return null
  return out
}
