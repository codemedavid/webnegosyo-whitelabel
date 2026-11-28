'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { isMultiBranchEnabled, type MultiBranchTenantFields } from '@/lib/outlets/multi-branch-flag'
import { readOutletSelection } from '@/lib/outlets/outlet-selection'
import type { BranchHoursContext } from '@/hooks/use-store-open-status'
import type { BranchHoursFields } from '@/lib/outlets/branch-hours'

type BranchHoursRow = BranchHoursFields & { id: string }

/**
 * Branch hours for a surface that is handed no branch list (the cart).
 *
 * One small read of the store's active branches (id + hours only), and the
 * customer's stored choice picked out of it, so the cart's open/closed gate
 * agrees with the menu and checkout. Single-location stores issue no query and
 * get `undefined` (the store's hours, as before). While loading, or if the read
 * fails, the answer is `undefined` too: the gate falls back to the store's own
 * hours and checkout + the server still judge the real branch.
 */
export function useStoredBranchHours({
  tenant,
  tenantSlug,
}: {
  tenant: (MultiBranchTenantFields & { id?: string | null }) | null | undefined
  tenantSlug: string
}): BranchHoursContext | undefined {
  const isEnabled = isMultiBranchEnabled(tenant ?? null)
  const tenantId = tenant?.id ?? null
  const [context, setContext] = useState<BranchHoursContext | undefined>(undefined)

  useEffect(() => {
    if (!isEnabled || !tenantId || typeof window === 'undefined') {
      setContext(undefined)
      return
    }

    let isCurrent = true
    const stored = readOutletSelection(window.localStorage, tenantSlug, Date.now())
    const apply = (rows: BranchHoursRow[]) => {
      if (!isCurrent) return
      const selected = stored ? rows.find((row) => row.id === stored.outletId) ?? null : null
      setContext({ selectedOutlet: selected, outlets: rows })
    }
    // Advisory only: any failure leaves the store's hours in charge.
    Promise.resolve()
      .then(() => createClient()
        .from('outlets')
        .select('id, operating_hours, timezone')
        .eq('tenant_id', tenantId)
        .eq('is_active', true))
      .then(({ data, error }) => {
        if (!error) apply((data ?? []) as unknown as BranchHoursRow[])
      })
      .catch(() => {})

    return () => {
      isCurrent = false
    }
  }, [isEnabled, tenantId, tenantSlug])

  return context
}
