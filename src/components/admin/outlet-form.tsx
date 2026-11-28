'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Clock, MapPin } from 'lucide-react'
import { OperatingHoursEditor } from '@/components/admin/hours/operating-hours-editor'
import { buildDefaultOperatingHours, normalizeOperatingHours, type OperatingHours } from '@/lib/operating-hours'
import { AddressAutocomplete } from '@/components/shared/address-autocomplete'
import { StorePinMismatchNotice, useStorePinCheck } from '@/components/admin/store-pin-check'
import { parseLatLng } from '@/lib/maps/apple/mapkit-address'
import { SimpleImageUpload } from '@/components/shared/simple-image-upload'
import {
  EMPTY_OUTLET_DRAFT,
  applyOutletAddressSelection,
  buildOutletWriteInput,
  clearOutletCoordinates,
  outletToDraft,
  previewOutletSlug,
  type OutletDraft,
  type PickedCoordinates,
} from '@/lib/outlets/outlet-form'
import type { OutletWriteInput } from '@/lib/outlets/outlet-repository'
import type { Outlet } from '@/types/database'

interface OutletFormProps {
  outlet: Outlet | null
  /** Mirrors the delivery settings form: falls back to manual entry when off. */
  mapboxEnabled?: boolean
  isSaving: boolean
  onCancel: () => void
  onSubmit: (input: OutletWriteInput) => void
  /** Lets the form ask "is the pin where the address says?" before saving. */
  tenantId?: string | null
  /** The store's week: what "Same as store hours" means, and the starting point for a branch's own. */
  storeHours?: unknown
  /** The store's "Close the storefront outside these hours" switch. */
  enforcesHours?: boolean
  /** Where the store's hours are edited. */
  storeHoursHref?: string
}

export function OutletForm({
  outlet,
  mapboxEnabled = true,
  isSaving,
  onCancel,
  onSubmit,
  tenantId = null,
  storeHours = null,
  enforcesHours = false,
  storeHoursHref,
}: OutletFormProps) {
  const { mismatchKm, ensurePinMatchesAddress } = useStorePinCheck(tenantId)
  const [draft, setDraft] = useState<OutletDraft>(
    outlet ? outletToDraft(outlet) : EMPTY_OUTLET_DRAFT
  )
  const [error, setError] = useState<string | null>(null)

  const set = <K extends keyof OutletDraft>(key: K, value: OutletDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }))

  // The week the owner last edited, kept while "Same as store" is picked so
  // flipping back and forth never throws their changes away.
  const [ownHours, setOwnHours] = useState<OperatingHours>(
    () => normalizeOperatingHours(draft.operating_hours) ?? normalizeOperatingHours(storeHours) ?? buildDefaultOperatingHours()
  )
  const usesOwnHours = draft.operating_hours !== null

  const setUsesOwnHours = (own: boolean) => set('operating_hours', own ? ownHours : null)
  const changeOwnHours = (next: OperatingHours) => {
    setOwnHours(next)
    set('operating_hours', next)
  }

  const slugPreview = previewOutletSlug(draft)
  const hasPin = draft.latitude !== '' && draft.longitude !== ''

  // Coordinates arrive only on a picked result; typing keeps any existing pin.
  const handleAddressChange = (address: string, coordinates?: PickedCoordinates) =>
    setDraft((current) => applyOutletAddressSelection(current, address, coordinates))

  const submit = async () => {
    try {
      // Same validation the repository runs, so the form can never report a
      // problem the server would accept, or accept one the server rejects.
      const input = buildOutletWriteInput(draft, { sortOrder: outlet?.sort_order })
      setError(null)
      if (tenantId && !(await ensurePinMatchesAddress(draft.address, input.latitude ?? null, input.longitude ?? null))) return
      onSubmit(input)
    } catch (validationError) {
      setError(validationError instanceof Error ? validationError.message : 'Check the form')
    }
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    void submit()
  }

  return (
    <Card>
      <CardContent className="py-6">
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="outlet-name">Branch name</Label>
              <Input
                id="outlet-name"
                value={draft.name}
                onChange={(event) => set('name', event.target.value)}
                placeholder="BGC High Street"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="outlet-slug">Branch link</Label>
              <Input
                id="outlet-slug"
                value={draft.slug}
                onChange={(event) => set('slug', event.target.value)}
                placeholder="bgc-high-street"
              />
              <p className="text-xs text-muted-foreground">
                {slugPreview
                  ? `Customers reach this branch at ?outlet=${slugPreview}`
                  : 'Leave blank to build one from the branch name.'}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="outlet-address">Address</Label>
            {/*
              Search-and-pin rather than two number boxes. The database rejects
              half a coordinate pair outright, so hand-typed lat/lng made a
              branch unsaveable with an error naming a constraint. Picking a
              result sets the address and both coordinates together.
            */}
            <AddressAutocomplete
              value={draft.address}
              coordinates={parseLatLng(draft.latitude, draft.longitude)}
              onChange={handleAddressChange}
              placeholder="Search or pin this branch's location"
              mapsEnabled={mapboxEnabled}
              purpose="store"
            />
            {hasPin ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span>Pinned at {draft.latitude}, {draft.longitude}</span>
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-foreground"
                  onClick={() => setDraft(clearOutletCoordinates)}
                >
                  Clear pin
                </button>
              </div>
            ) : null}
          </div>
          <p className="-mt-3 text-xs text-muted-foreground">
            Optional, but an unpinned branch cannot be matched to a customer&apos;s location — it
            will only ever appear in the manual list.
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="outlet-phone">Phone</Label>
              <Input
                id="outlet-phone"
                value={draft.phone}
                onChange={(event) => set('phone', event.target.value)}
                placeholder="+63 917 123 4567"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="outlet-radius">Delivery radius (km)</Label>
              <Input
                id="outlet-radius"
                value={draft.delivery_radius_km}
                onChange={(event) => set('delivery_radius_km', event.target.value)}
                placeholder="Leave blank for no limit"
              />
            </div>
          </div>

          <SimpleImageUpload
            currentImageUrl={draft.image_url}
            onImageUploaded={(url) => set('image_url', url)}
            folder="outlets"
            label="Branch photo"
            description="Optional. Branches without a photo show a placeholder tile on the branch chooser."
          />

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label htmlFor="outlet-dine-in">Supports dine-in</Label>
              <Switch
                id="outlet-dine-in"
                checked={draft.supports_dine_in}
                onCheckedChange={(checked) => set('supports_dine_in', checked)}
              />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="outlet-pickup">Supports pickup</Label>
              <Switch
                id="outlet-pickup"
                checked={draft.supports_pickup}
                onCheckedChange={(checked) => set('supports_pickup', checked)}
              />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="outlet-delivery">Supports delivery</Label>
              <Switch
                id="outlet-delivery"
                checked={draft.supports_delivery}
                onCheckedChange={(checked) => set('supports_delivery', checked)}
              />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="outlet-active">Visible to customers</Label>
              <Switch
                id="outlet-active"
                checked={draft.is_active}
                onCheckedChange={(checked) => set('is_active', checked)}
              />
            </div>
          </div>

          <div className="space-y-3 rounded-lg border p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <Label htmlFor="outlet-own-hours" className="flex items-center gap-2">
                  <Clock className="h-4 w-4" /> Different hours for this branch
                </Label>
                <p className="mt-1 text-xs text-muted-foreground">
                  {usesOwnHours
                    ? 'This branch opens and closes on its own week below.'
                    : 'Off: this branch follows the store\'s opening hours.'}{' '}
                  {storeHoursHref ? (
                    <Link href={storeHoursHref} className="underline underline-offset-2 hover:text-foreground">
                      Store hours
                    </Link>
                  ) : null}
                </p>
              </div>
              <Switch id="outlet-own-hours" checked={usesOwnHours} onCheckedChange={setUsesOwnHours} />
            </div>
            {usesOwnHours && <OperatingHoursEditor hours={ownHours} onChange={changeOwnHours} labelPrefix="Branch " />}
            {!enforcesHours && (
              <p className="text-xs text-muted-foreground">
                Customers can still order outside opening hours until you turn on &ldquo;Close the storefront
                outside these hours&rdquo; in Settings → Hours. Scheduled orders use these hours either way.
              </p>
            )}
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
          <StorePinMismatchNotice mismatchKm={mismatchKm} onSaveAnyway={() => void submit()} isSaving={isSaving} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onCancel} disabled={isSaving}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving}>
              {outlet ? 'Save branch' : 'Add branch'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
