'use client'

import { useState, useTransition } from 'react'
import { Bike, Save } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { updateTenantLalamoveForAdminAction } from '@/actions/tenants'
import { LALAMOVE_MARKETS, LALAMOVE_SERVICE_TYPES } from '@/lib/lalamove-settings'

interface LalamoveSettingsInitial {
  lalamove_enabled: boolean
  lalamove_market: string
  lalamove_service_type: string
  lalamove_sandbox: boolean
  lalamove_sender_name: string
  lalamove_sender_phone: string
  // Secrets are never sent to the client; we only learn whether they exist.
  has_api_key: boolean
  has_secret_key: boolean
}

interface LalamoveSettingsFormProps {
  tenantId: string
  tenantSlug: string
  // Lalamove pickup uses the store location managed in the delivery-settings card.
  hasStoreLocation: boolean
  initial: LalamoveSettingsInitial
}

const SELECT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm disabled:cursor-not-allowed disabled:opacity-50'

export function LalamoveSettingsForm({
  tenantId,
  tenantSlug,
  hasStoreLocation,
  initial,
}: LalamoveSettingsFormProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const [enabled, setEnabled] = useState<boolean>(initial.lalamove_enabled)
  const [market, setMarket] = useState<string>(initial.lalamove_market || 'PH')
  const [serviceType, setServiceType] = useState<string>(
    initial.lalamove_service_type || 'MOTORCYCLE'
  )
  const [sandbox, setSandbox] = useState<boolean>(initial.lalamove_sandbox)
  const [senderName, setSenderName] = useState<string>(initial.lalamove_sender_name)
  const [senderPhone, setSenderPhone] = useState<string>(initial.lalamove_sender_phone)
  // Blank-to-keep credential fields: empty means "leave the stored value as-is".
  const [apiKey, setApiKey] = useState<string>('')
  const [secretKey, setSecretKey] = useState<string>('')

  const handleSave = () => {
    startTransition(async () => {
      try {
        const result = await updateTenantLalamoveForAdminAction(tenantId, {
          lalamove_enabled: enabled,
          lalamove_market: market,
          lalamove_service_type: serviceType,
          lalamove_sandbox: sandbox,
          lalamove_api_key: apiKey,
          lalamove_secret_key: secretKey,
          lalamove_sender_name: senderName,
          lalamove_sender_phone: senderPhone,
        })

        if ('error' in result && result.error) {
          toast.error(result.error)
          return
        }

        if (result.convexSynced === false) {
          toast.warning('Saved, but the live order backend could not be updated. Try again shortly.')
        } else {
          toast.success('Lalamove settings saved')
        }
        // Clear the write-only credential inputs after a successful save.
        setApiKey('')
        setSecretKey('')
        router.refresh()
      } catch {
        toast.error('Failed to save Lalamove settings')
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bike className="h-5 w-5" /> Lalamove Delivery
        </CardTitle>
        <CardDescription>
          Connect your Lalamove account so customers get live delivery quotes at checkout. The
          driver picks up from your store location and calls your pickup contact below.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label htmlFor="lalamove-enabled" className="font-medium">
              Enable Lalamove delivery
            </Label>
            <p className="text-sm text-muted-foreground">
              Turn this on to offer live Lalamove quotes and bookings.
            </p>
          </div>
          <Switch
            id="lalamove-enabled"
            checked={enabled}
            onCheckedChange={setEnabled}
            disabled={isPending}
            aria-label="Enable Lalamove delivery"
          />
        </div>

        {enabled && !hasStoreLocation && (
          <p className="text-xs text-red-600" role="alert">
            Set your store location in the Distance-Based Delivery section above — Lalamove uses it
            as the pickup point and won&apos;t quote without it.
          </p>
        )}

        {enabled && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="lalamove-market" className="font-medium">
                  Market
                </Label>
                <select
                  id="lalamove-market"
                  value={market}
                  onChange={(e) => setMarket(e.target.value)}
                  disabled={isPending}
                  className={SELECT_CLASS}
                >
                  {LALAMOVE_MARKETS.map((code) => (
                    <option key={code} value={code} className="bg-background text-foreground">
                      {code}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">Your Lalamove country/market.</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="lalamove-service-type" className="font-medium">
                  Service type
                </Label>
                <select
                  id="lalamove-service-type"
                  value={serviceType}
                  onChange={(e) => setServiceType(e.target.value)}
                  disabled={isPending}
                  className={SELECT_CLASS}
                >
                  {LALAMOVE_SERVICE_TYPES.map((type) => (
                    <option key={type} value={type} className="bg-background text-foreground">
                      {type}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">Vehicle used for delivery.</p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="lalamove-sender-name" className="font-medium">
                  Pickup contact name
                </Label>
                <Input
                  id="lalamove-sender-name"
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  placeholder="e.g. Front Counter"
                  disabled={isPending}
                />
                <p className="text-xs text-muted-foreground">
                  Name the driver sees. Defaults to your store name.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="lalamove-sender-phone" className="font-medium">
                  Pickup contact phone
                </Label>
                <Input
                  id="lalamove-sender-phone"
                  type="tel"
                  inputMode="tel"
                  value={senderPhone}
                  onChange={(e) => setSenderPhone(e.target.value)}
                  placeholder="e.g. +639171234567"
                  disabled={isPending}
                />
                <p className="text-xs text-muted-foreground">
                  The number the driver calls for pickup — your store, not the customer.
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="lalamove-api-key" className="font-medium">
                  API key
                </Label>
                <Input
                  id="lalamove-api-key"
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={initial.has_api_key ? 'Saved — leave blank to keep' : 'Enter API key'}
                  disabled={isPending}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="lalamove-secret-key" className="font-medium">
                  Secret key
                </Label>
                <Input
                  id="lalamove-secret-key"
                  type="password"
                  autoComplete="off"
                  value={secretKey}
                  onChange={(e) => setSecretKey(e.target.value)}
                  placeholder={
                    initial.has_secret_key ? 'Saved — leave blank to keep' : 'Enter secret key'
                  }
                  disabled={isPending}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="lalamove-sandbox" className="font-medium">
                  Sandbox mode
                </Label>
                <p className="text-sm text-muted-foreground">
                  Use Lalamove&apos;s test environment. Turn off for live deliveries.
                </p>
              </div>
              <Switch
                id="lalamove-sandbox"
                checked={sandbox}
                onCheckedChange={setSandbox}
                disabled={isPending}
                aria-label="Enable Lalamove sandbox mode"
              />
            </div>

            <p className="text-xs text-muted-foreground">
              Lalamove&apos;s live quote takes precedence over any distance-based fee. Changes apply
              to <span className="font-medium">{tenantSlug}</span>&apos;s storefront after saving.
            </p>
          </>
        )}

        <div className="pt-2">
          <Button onClick={handleSave} disabled={isPending}>
            <Save className="mr-2 h-4 w-4" /> {isPending ? 'Saving…' : 'Save Lalamove Settings'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
