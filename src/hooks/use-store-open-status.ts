'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  ALWAYS_OPEN_STATUS,
  getStoreOpenStatus,
  type StoreHoursSource,
  type StoreOpenStatus,
} from '@/lib/store-open-status'
import {
  getCombinedOpenStatus,
  storefrontHoursSources,
  type BranchHoursFields,
} from '@/lib/outlets/branch-hours'

/** How often the status re-evaluates, so a page left open crosses closing time. */
const REFRESH_INTERVAL_MS = 60_000

/** Where the customer stands with branches, when the store has them. */
export interface BranchHoursContext {
  /** The branch being ordered from; its hours (own, else the store's) decide. */
  selectedOutlet?: BranchHoursFields | null
  /** With no branch chosen yet: open while the store OR any branch with its own hours is. */
  outlets?: readonly BranchHoursFields[] | null
}

/**
 * Live "is this store taking orders right now" status for client components.
 *
 * Deliberately reports OPEN on the first render: the menu page is statically
 * rendered with ISR (`revalidate = 300`), so anything the server bakes in is up to
 * five minutes stale and would disagree with the client's own clock — a hydration
 * mismatch. Resolving after mount means the banner appears a frame late, which is
 * the right trade against rendering a wrong answer or breaking hydration.
 *
 * Re-evaluates every minute so the closed state appears (and clears) on time.
 * Branch hours: see `src/lib/outlets/branch-hours.ts`. The store's switch and
 * pre-launch still decide for every branch.
 */
export function useStoreOpenStatus(
  source: StoreHoursSource | null | undefined,
  branch?: BranchHoursContext,
): StoreOpenStatus {
  const [status, setStatus] = useState<StoreOpenStatus>(ALWAYS_OPEN_STATUS)

  const enforce = source?.enforce_operating_hours === true
  const isPrelaunch = source?.is_prelaunch === true
  const selectedOutlet = branch?.selectedOutlet ?? null
  const outlets = branch?.outlets ?? null

  // Every candidate week, as a string: callers hand in fresh objects on each
  // render, and the effect must only re-run when the hours really changed.
  const sourcesKey = useMemo(() => {
    if (!enforce || isPrelaunch) return ''
    return JSON.stringify(storefrontHoursSources({ store: source, selectedOutlet, outlets }))
  }, [enforce, isPrelaunch, source, selectedOutlet, outlets])

  useEffect(() => {
    // Pre-launch does not depend on the clock: resolve once after mount (never
    // on the first render, for the same hydration reason as the hours).
    if (isPrelaunch) {
      setStatus(getStoreOpenStatus({ is_prelaunch: true }, new Date()))
      return
    }
    if (!enforce || sourcesKey === '') {
      setStatus(ALWAYS_OPEN_STATUS)
      return
    }

    const sources = JSON.parse(sourcesKey) as StoreHoursSource[]
    const evaluate = () => setStatus(getCombinedOpenStatus(sources, new Date()))

    evaluate()
    const timer = setInterval(evaluate, REFRESH_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [enforce, isPrelaunch, sourcesKey])

  return status
}
