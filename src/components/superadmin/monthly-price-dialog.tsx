'use client'

/**
 * Setting a tenant's custom monthly subscription amount (PHP).
 *
 * Each tenant can have a negotiated or custom monthly rate stored in
 * `tenant_subscriptions.monthly_price_php`. Updating this updates the
 * collections totals, prefilled payment amount, and merchant billing screen
 * without granting or revoking access.
 */

import { useState, useTransition } from 'react'
import { setTenantMonthlyPriceAction } from '@/app/actions/subscriptions'
import { MONTHLY_PRICE_PHP } from '@/lib/billing/plan'
import {
  DIALOG_CANCEL_BUTTON,
  DIALOG_FIELD,
  DIALOG_HINT,
  DIALOG_LABEL,
  DIALOG_PRIMARY_BUTTON,
} from '@/components/superadmin/ui/dialog-tokens'

interface MonthlyPriceDialogProps {
  tenantId: string
  tenantName: string
  monthlyPricePhp: number
  onClose: () => void
  onSaved: () => void
}

export function MonthlyPriceDialog({
  tenantId,
  tenantName,
  monthlyPricePhp,
  onClose,
  onSaved,
}: MonthlyPriceDialogProps) {
  const [priceInput, setPriceInput] = useState(String(monthlyPricePhp))
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const parsed = Number(priceInput)
  const isValid = priceInput.trim() !== '' && Number.isFinite(parsed) && parsed >= 0

  const handleSubmit = () => {
    if (!isValid) {
      setError('Enter a valid amount (0 or higher).')
      return
    }
    setError(null)

    startTransition(async () => {
      const result = await setTenantMonthlyPriceAction(tenantId, parsed)

      if (!result.success) {
        setError(result.error)
        return
      }

      onSaved()
      onClose()
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-neutral-950 p-6 shadow-2xl">
        <h2 className="text-lg font-bold text-white">Monthly subscription amount</h2>
        <p className="mt-1 text-sm text-white/55">{tenantName}</p>

        <label className="mt-4 block text-sm">
          <span className={DIALOG_LABEL}>Monthly rate (₱)</span>
          <input
            type="number"
            min="0"
            step="1"
            value={priceInput}
            onChange={(event) => setPriceInput(event.target.value)}
            data-testid="monthly-price-input"
            className={DIALOG_FIELD}
          />
        </label>

        <p className={DIALOG_HINT}>
          Standard rate is ₱{MONTHLY_PRICE_PHP.toLocaleString('en-PH')}/month. Changing
          this updates the tenant&apos;s expected monthly fee and what they see in their
          subscription details.
        </p>

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-400/20 bg-red-400/10 px-3 py-2 text-sm text-red-300"
          >
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            className={DIALOG_CANCEL_BUTTON}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isPending || !isValid}
            data-testid="monthly-price-save"
            className={DIALOG_PRIMARY_BUTTON}
          >
            {isPending ? 'Saving…' : 'Save amount'}
          </button>
        </div>
      </div>
    </div>
  )
}
