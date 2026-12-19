'use client'

import { useMemo, useState } from 'react'
import { Check, ChevronLeft, Crosshair, MapPin, Search, Store } from 'lucide-react'
import { buildOutletCard, filterOutletsByQuery, type StoreWeek } from '@/lib/outlets/outlet-card'
import { OUTLET_MODE_LABELS } from '@/lib/outlets/outlet-modes'
import type { OutletOrderMode, RankedOutlet } from '@/lib/outlets/nearest-outlet'
import type { SelectableOutlet } from '@/lib/outlets/outlet-selection'

/** The branch fields this screen renders beyond what selection needs. */
export interface PickerOutlet extends SelectableOutlet {
  address: string | null
  image_url: string | null
  operating_hours: unknown
  timezone: string | null
}

interface OutletPickerScreenProps {
  /**
   * Null only on the checkout-timing path, where a merchant's custom order type
   * (say "Catering") maps to no mode. Every branch is then on offer, so the
   * subtitle drops the mode rather than naming the wrong one.
   */
  mode: OutletOrderMode | null
  ranked: RankedOutlet<PickerOutlet>[]
  isLocating: boolean
  /**
   * Null where there is nothing to locate against — the checkout path never
   * asks for the customer's position. Rendering the button anyway would put an
   * enabled control on screen that does nothing when tapped.
   */
  onLocate: (() => void) | null
  /** Null when the mode was forced (one mode on offer) and there is no step back. */
  onBack: (() => void) | null
  /** Why the customer is being asked again, when they have been before. */
  notice?: string | null
  onSelect: (outletId: string) => void
  /**
   * The branch the customer is already ordering from (a return visit). Pinned
   * first and marked, so continuing is one tap and switching is another.
   */
  currentOutletId?: string | null
  /** Injected so the open/closed label is decided once, not per render tick. */
  now: Date
  /** The store's week: what a branch on "Same as store hours" shows. */
  storeHours?: StoreWeek | null
}

/**
 * Second screen: which branch?
 *
 * Every claim on a card comes from `buildOutletCard`, which is where the
 * degradation rules live — a branch with no hours of its own shows the store's, a branch with
 * no address loses its direction link rather than offering a dead one. This
 * component only lays them out.
 *
 * Search covers name and address together because a customer usually knows
 * where they are rather than what the merchant named the branch.
 */
export function OutletPickerScreen({
  mode,
  ranked,
  isLocating,
  onLocate,
  onBack,
  notice,
  onSelect,
  currentOutletId = null,
  now,
  storeHours = null,
}: OutletPickerScreenProps) {
  const [query, setQuery] = useState('')

  const visible = useMemo(() => {
    const matches = filterOutletsByQuery(
      ranked.map((entry) => entry.outlet),
      query
    )
    const allowed = new Set(matches.map((outlet) => outlet.id))
    const filtered = ranked.filter((entry) => allowed.has(entry.outlet.id))
    const current = filtered.filter((entry) => entry.outlet.id === currentOutletId)
    return [...current, ...filtered.filter((entry) => entry.outlet.id !== currentOutletId)]
  }, [ranked, query, currentOutletId])

  return (
    <div className="flex min-h-full w-full flex-col">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/95 px-3 py-3 backdrop-blur">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to order type"
            className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-muted"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        ) : (
          <span className="h-10 w-10" aria-hidden />
        )}
        <h1 className="flex-1 text-center text-lg font-semibold">Select Your Outlet</h1>
        {onLocate ? (
          <button
            type="button"
            onClick={onLocate}
            disabled={isLocating}
            aria-label="Use my location"
            className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-muted disabled:opacity-50"
          >
            <Crosshair className={`h-6 w-6 ${isLocating ? 'animate-pulse' : ''}`} />
          </button>
        ) : (
          <span className="h-10 w-10" aria-hidden />
        )}
      </header>

      {notice && (
        <p
          role="status"
          className="mx-4 mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          {notice}
        </p>
      )}

      <div className="px-4 py-4">
        <label className="relative block">
          <span className="sr-only">Search for a branch</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search for a branch"
            className="w-full rounded-full bg-muted py-3.5 pl-12 pr-4 text-base outline-none focus:ring-2 focus:ring-primary"
          />
        </label>
        <p className="mt-2 px-1 text-xs text-muted-foreground">
          {mode ? `Showing branches for ${OUTLET_MODE_LABELS[mode].toLowerCase()}` : 'Showing all branches'}
        </p>
      </div>

      <div className="flex-1 space-y-5 px-4 pb-10">
        {visible.map(({ outlet, distanceKm, withinDeliveryRadius }) => {
          const card = buildOutletCard(
            {
              id: outlet.id,
              slug: outlet.slug,
              name: outlet.name,
              address: outlet.address,
              image_url: outlet.image_url,
              latitude: outlet.latitude,
              longitude: outlet.longitude,
              operating_hours: outlet.operating_hours,
              timezone: outlet.timezone,
            },
            now,
            storeHours
          )
          const outOfRange = mode === 'delivery' && !withinDeliveryRadius
          const isCurrent = outlet.id === currentOutletId

          return (
            <div key={outlet.id} className="space-y-2">
              <button
                type="button"
                onClick={() => onSelect(outlet.id)}
                disabled={outOfRange}
                /**
                 * The open/closed line and the distance sit outside this button
                 * so they can hold a link, which means the button's own
                 * accessible name would otherwise be the branch name alone —
                 * a screen reader user would hear no hint that it is shut or
                 * out of range. Spelled out here rather than restructured
                 * because the visual grouping is already correct.
                 */
                aria-label={[
                  outlet.name,
                  isCurrent ? 'current branch' : null,
                  card.isOpen ? 'Open' : 'Closed',
                  outOfRange ? 'outside delivery area' : null,
                ]
                  .filter(Boolean)
                  .join(' — ')}
                aria-current={isCurrent ? 'true' : undefined}
                className={`relative block w-full overflow-hidden rounded-2xl text-left transition-opacity disabled:opacity-50 ${
                  isCurrent ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : ''
                }`}
              >
                {isCurrent && (
                  <span className="absolute left-3 top-3 z-[1] inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground shadow">
                    <Check className="h-3.5 w-3.5" aria-hidden />
                    Current branch
                  </span>
                )}
                {outlet.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={outlet.image_url}
                    alt={outlet.name}
                    className="h-44 w-full rounded-2xl object-cover"
                  />
                ) : (
                  <span className="flex h-44 w-full items-center justify-center rounded-2xl bg-muted">
                    <Store className="h-10 w-10 text-muted-foreground" strokeWidth={1.5} />
                  </span>
                )}
                <span className="mt-3 block text-base font-bold">{outlet.name}</span>
              </button>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className={card.isOpen ? 'font-medium text-emerald-600' : 'font-medium text-muted-foreground'}>
                  {card.isOpen ? 'Open' : 'Closed'}
                </span>
                {card.isOpen && card.closesAt && (
                  <>
                    <span className="text-muted-foreground">|</span>
                    <span className="text-muted-foreground">Closes {card.closesAt}</span>
                  </>
                )}
                {!card.isOpen && card.nextOpenLabel && (
                  <>
                    <span className="text-muted-foreground">|</span>
                    <span className="text-muted-foreground">Opens {card.nextOpenLabel}</span>
                  </>
                )}
                {card.directionsUrl && (
                  <a
                    href={card.directionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-auto underline underline-offset-2"
                  >
                    Get Direction
                  </a>
                )}
              </div>

              {outlet.address && (
                <p className="flex items-start gap-2 text-sm text-muted-foreground">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{outlet.address}</span>
                </p>
              )}

              {distanceKm !== null && (
                <p className="text-sm text-muted-foreground">{distanceKm.toFixed(1)} km away</p>
              )}

              {outOfRange && (
                <p className="text-sm text-amber-600">Outside this branch&apos;s delivery area</p>
              )}
            </div>
          )
        })}

        {visible.length === 0 && (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {query.trim()
              ? `No branches match “${query.trim()}”.`
              : 'No branches offer this option right now.'}
          </p>
        )}
      </div>
    </div>
  )
}
