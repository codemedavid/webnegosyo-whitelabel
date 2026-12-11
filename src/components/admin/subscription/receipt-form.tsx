'use client'

/**
 * "Send your receipt": amount, how they paid, the reference number, the date
 * and a photo of the receipt. Posts to /api/subscription/receipts; the team
 * checks it within 3 days.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'

const FIELD = 'mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2.5 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none'

export function ReceiptForm({ tenantId, suggestedAmount, today }: { tenantId: string; suggestedAmount: number | null; today: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  if (done) {
    return (
      <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900" role="status">
        Got it, salamat! We will check your payment within 3 days.
      </p>
    )
  }

  return (
    <form
      className="mt-3 grid gap-4 sm:grid-cols-2"
      onSubmit={async (event) => {
        event.preventDefault()
        setBusy(true)
        setError(null)
        const form = new FormData(event.currentTarget)
        form.set('tenantId', tenantId)
        try {
          const response = await fetch('/api/subscription/receipts', { method: 'POST', body: form })
          const body = (await response.json().catch(() => ({}))) as { error?: string }
          if (!response.ok) {
            setError(body.error ?? 'Could not send. Try again.')
            return
          }
          setDone(true)
          router.refresh()
        } catch {
          setError('No connection. Try again.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <label className="text-sm text-neutral-700">
        Amount you sent (₱)
        <input name="amountPhp" inputMode="decimal" required defaultValue={suggestedAmount ?? ''} className={FIELD} />
      </label>
      <label className="text-sm text-neutral-700">
        Paid with
        <select name="method" defaultValue="gcash" className={FIELD}>
          <option value="gcash">GCash</option>
          <option value="bank">Bank transfer</option>
          <option value="other">Other</option>
        </select>
      </label>
      <label className="text-sm text-neutral-700">
        Reference number
        <input name="reference" required minLength={4} maxLength={64} autoComplete="off" className={FIELD} placeholder="From your GCash or bank receipt" />
      </label>
      <label className="text-sm text-neutral-700">
        Date paid
        <input name="paidOn" type="date" required max={today} defaultValue={today} className={FIELD} />
      </label>
      <label className="text-sm text-neutral-700 sm:col-span-2">
        Photo of the receipt
        <input name="file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="mt-1 block w-full text-sm" />
        <span className="mt-1 block text-xs text-neutral-500">A screenshot is fine. Under 4 MB.</span>
      </label>
      <label className="text-sm text-neutral-700 sm:col-span-2">
        Note (optional)
        <input name="note" maxLength={500} className={FIELD} />
      </label>
      {error && (
        <p className="text-sm font-medium text-red-700 sm:col-span-2" role="alert">{error}</p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="rounded-xl bg-neutral-900 px-4 py-3 text-base font-semibold text-white disabled:opacity-60 sm:col-span-2"
      >
        {busy ? 'Sending…' : 'Send receipt'}
      </button>
    </form>
  )
}
