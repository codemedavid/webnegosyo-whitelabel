'use client'

import { useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { restyleFromLogoAction } from '@/app/actions/brand-restyle'

interface RestyleFromLogoProps {
  tenantId: string
  hasLogo: boolean
  /** Puts the values in the Studio draft (preview, undo, publish). */
  onApply: (values: Record<string, string>) => void
}

/**
 * "Restyle from my logo": the brand kit the set-up link builds, offered to
 * stores that already exist. It only fills the draft; nothing changes for
 * customers until the owner publishes.
 */
export function RestyleFromLogo({ tenantId, hasLogo, onApply }: RestyleFromLogoProps) {
  const [isBusy, setIsBusy] = useState(false)

  async function restyle() {
    setIsBusy(true)
    const result = await restyleFromLogoAction(tenantId).catch(() => ({ success: false as const, error: 'Could not restyle from your logo just now.' }))
    setIsBusy(false)
    if (!result.success) {
      toast.error(result.error)
      return
    }
    onApply(result.values)
    toast.success('Your logo’s look is in the preview', { description: 'Nothing changes for customers until you publish. Undo takes it back.' })
  }

  return (
    <div className="mb-3 rounded-[10px] border border-[#E5E0D6] px-3 py-2.5">
      <div className="flex items-start gap-2.5">
        <Sparkles className="mt-0.5 h-4 w-4 flex-shrink-0 text-[#1D1815]" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-bold">Restyle from my logo</div>
          <div className="mt-px text-[11px] text-[#8B857B]">
            {hasLogo
              ? 'Reads your logo’s colors, feel and lettering, then styles the menu, cart, checkout and order page. You preview it first.'
              : 'Add your logo first, then we style the whole store from it.'}
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={restyle}
        disabled={!hasLogo || isBusy}
        className="mt-2.5 inline-flex w-full items-center justify-center gap-2 rounded-[8px] bg-[#1D1815] px-3 py-2 text-[12.5px] font-bold text-white transition-opacity disabled:opacity-50"
      >
        {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        {isBusy ? 'Reading your logo…' : 'Restyle my store'}
      </button>
    </div>
  )
}
