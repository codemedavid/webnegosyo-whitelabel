'use client'

import { useEffect, useMemo, useState } from 'react'
import { CustomWelcomePage } from '@/components/customer/custom-welcome-page'
import { OutletModeScreen } from '@/components/customer/outlet-mode-screen'
import { OutletPickerScreen, type PickerOutlet } from '@/components/customer/outlet-picker-screen'
import { resolveAvailableModes } from '@/lib/outlets/outlet-modes'
import {
  resolveWelcomeTheme,
  shouldShowOrderTypeStep,
  type WelcomeTenantFields,
} from '@/lib/outlets/welcome-page'
import type { OutletOrderMode, RankedOutlet } from '@/lib/outlets/nearest-outlet'
import { resolveCustomWelcomeDesign } from '@/lib/welcome-builder/welcome-mode'
import type { Tenant } from '@/types/database'

interface OutletSplashProps {
  tenantName: string
  /** Full tenant row — feeds the branded store header on the welcome page. */
  tenant?: Tenant | null
  /** Store logo for the welcome header, when the merchant enables it. */
  logoUrl?: string | null
  /** Optional promo image shown above the choices; absent renders no gap. */
  promoImageUrl?: string | null
  promoHeadline?: string | null
  /** Every active branch — the modes on offer are derived from these. */
  outlets: readonly PickerOutlet[]
  /** Why we are asking — drives the explanatory line, if any. */
  reason: string | null
  isLocating: boolean
  onLocate: () => void
  /** Mode null ranks every active branch (single-CTA entry). */
  rankFor: (mode: OutletOrderMode | null) => { outlets: RankedOutlet<PickerOutlet>[] }
  /** Mode null = the customer entered via the CTA; checkout asks the mode. */
  onSelect: (outletId: string, mode: OutletOrderMode | null) => void
  /** Welcome-page design columns; null/absent keeps the shipped screen. */
  welcome?: WelcomeTenantFields | null
  /**
   * The branch the customer already chose, when they are shown the list again
   * on a return visit. Opens straight on the branch list (back still reaches
   * the first screen) with this branch pinned first and marked current.
   */
  currentOutletId?: string | null
  /** The mode remembered with `currentOutletId`; null = entered via the CTA. */
  initialMode?: OutletOrderMode | null
}

const REASON_MESSAGE: Record<string, string> = {
  'unknown-link': 'That branch link is no longer available — please pick a branch.',
  'outlet-unavailable': 'The branch you chose last time is closed. Please pick another.',
  'mode-unsupported': 'Your usual branch no longer offers that option. Please choose again.',
}

/**
 * Full-screen branch chooser: how do you want your order, then from where.
 *
 * Shown only when the tenant has two or more active branches and the customer
 * has not already chosen one. Handing off to the existing menu unchanged is the
 * whole point — this never wraps or replaces it.
 *
 * The two screens are one component because they share one piece of state (the
 * chosen mode) and one exit (a branch id plus that mode). Splitting them across
 * routes would put the customer's half-made choice in the URL, where the back
 * button and a stale link could contradict it.
 */
export function OutletSplash({
  tenantName,
  tenant,
  logoUrl,
  promoImageUrl,
  promoHeadline,
  outlets,
  reason,
  isLocating,
  onLocate,
  rankFor,
  onSelect,
  welcome,
  currentOutletId = null,
  initialMode = null,
}: OutletSplashProps) {
  const isRevisit = currentOutletId !== null
  const [mode, setMode] = useState<OutletOrderMode | null>(isRevisit ? initialMode : null)
  // Single-CTA entry: the welcome page shows one button, and pressing it goes
  // straight to the branch list with no mode chosen — checkout asks instead.
  const showTiles = shouldShowOrderTypeStep(welcome)
  const [hasStarted, setHasStarted] = useState(isRevisit)

  // Offer to locate once, in the background. Neither screen waits on it.
  useEffect(() => {
    onLocate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The menu page is mounted underneath this overlay. Left scrollable, iOS
  // Safari paints the scrolled menu in the strip under its translucent toolbar
  // — product cards bleeding through below the welcome page. Lock the body for
  // as long as the splash is up; restore whatever was there on the way out.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [])

  const modes = useMemo(() => resolveAvailableModes(outlets), [outlets])

  // A published Welcome Builder page replaces the classic first screen. It is
  // parsed once per stored value, not on every render.
  const designSource = welcome?.welcome_design
  const isDesignEnabled = welcome?.welcome_design_enabled
  const customDesign = useMemo(
    () => resolveCustomWelcomeDesign({ welcome_design: designSource, welcome_design_enabled: isDesignEnabled }),
    [designSource, isDesignEnabled]
  )
  const isCustom = customDesign !== null

  // One clock reading for the whole picker: deriving `new Date()` per card
  // would let two branches on the same screen disagree across a midnight
  // boundary. Safe to read at first render because this component only mounts
  // after hydration, so there is no server markup for it to contradict. Re-read
  // on each mode change so a long-idle tab does not show yesterday's status.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => setNow(new Date()), [mode, hasStarted])

  // A tenant offering exactly one mode is not asking a question. Skip straight
  // to the branch list rather than showing a single tile that must be tapped —
  // and then there is nothing to go back to. The CTA entry never skips: the
  // welcome page IS the merchant's branded front door.
  // The custom page never skips either: its tiles AND its start buttons both
  // work whatever the classic entry setting says.
  const isModeForced = !isCustom && showTiles && modes.length === 1
  const effectiveMode = mode ?? (isModeForced ? modes[0] : null)

  const isPickerOpen = isCustom
    ? mode !== null || hasStarted
    : showTiles
      ? effectiveMode !== null
      : hasStarted
  const pickerMode = isCustom || showTiles ? effectiveMode : null
  const backToWelcome = () => {
    setMode(null)
    setHasStarted(false)
  }

  const message = reason ? REASON_MESSAGE[reason] : null
  const surfaceColor = resolveWelcomeTheme(welcome).backgroundColor

  if (customDesign && !isPickerOpen) {
    return (
      <div data-testid="welcome-surface" className="fixed inset-0 z-[110] flex flex-col overflow-y-auto bg-background">
        <CustomWelcomePage
          design={customDesign}
          storeName={tenantName}
          logoUrl={logoUrl ?? null}
          modes={modes}
          message={message}
          onChooseMode={setMode}
          onStart={() => setHasStarted(true)}
        />
      </div>
    )
  }

  return (
    <div
      data-testid="welcome-surface"
      className="fixed inset-0 z-[110] overflow-y-auto bg-background"
      // The welcome page is capped at a readable column width, so on anything
      // wider than that the merchant's colour has to be painted behind it too —
      // otherwise the brand ends at the column edge. The branch picker keeps
      // the default surface: that palette belongs to the welcome page only.
      style={{ backgroundColor: (isPickerOpen ? null : surfaceColor) ?? undefined }}
    >
      <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col">
        {!isPickerOpen ? (
          <OutletModeScreen
            tenantName={tenantName}
            tenant={tenant}
            logoUrl={logoUrl}
            promoImageUrl={promoImageUrl}
            promoHeadline={promoHeadline}
            modes={modes}
            message={message}
            onSelect={setMode}
            welcome={welcome}
            onStartOrdering={() => setHasStarted(true)}
          />
        ) : (
          <OutletPickerScreen
            mode={pickerMode}
            ranked={rankFor(pickerMode).outlets}
            isLocating={isLocating}
            onLocate={onLocate}
            onBack={
              isCustom
                ? backToWelcome
                : showTiles
                  ? isModeForced
                    ? null
                    : () => setMode(null)
                  : () => setHasStarted(false)
            }
            onSelect={(outletId) => onSelect(outletId, pickerMode)}
            storeHours={tenant ?? null}
            currentOutletId={currentOutletId}
            now={now}
          />
        )}
      </div>
    </div>
  )
}
