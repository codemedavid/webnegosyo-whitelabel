'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { prepBatchAction } from '@/app/actions/inventory'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { PrepPlan } from '@/lib/inventory/prep-batch'
import { STORE_POOL_LABEL, type SelectableBranch } from '@/lib/inventory/stock-outlet'
import type { InventoryItem } from '@/types/database'

interface PrepBatchDialogProps {
  tenantId: string
  tenantSlug: string
  item: InventoryItem
  unit: string
  branches: SelectableBranch[]
  initialOutlet: string | null
  onClose: () => void
  onSaved: (balances: Record<string, number>) => void
}

export function PrepBatchDialog({
  tenantId, tenantSlug, item, unit, branches, initialOutlet, onClose, onSaved,
}: PrepBatchDialogProps) {
  const [location, setLocation] = useState(initialOutlet ?? (branches.length > 1 ? '' : 'pool'))
  const [amount, setAmount] = useState('')
  const [review, setReview] = useState<{ plan: PrepPlan; key: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const quantity = Number(amount)

  async function submit() {
    if (busy || !location || !(quantity > 0)) return
    setBusy(true)
    setError('')
    try {
      const result = await prepBatchAction(tenantId, tenantSlug, {
        inventory_item_id: item.id, quantity, outletId: location === 'pool' ? null : location,
        ...(review && { requestId: review.key, expected: review.plan }),
      })
      if ('error' in result) setError(result.error)
      else if ('plan' in result) {
        if (result.plan.unitId !== item.stock_unit_id) setError('The stock unit changed. Refresh and try again.')
        else setReview({ plan: result.plan, key: crypto.randomUUID() })
      } else {
        onSaved(result.balances)
        toast.success(`Added ${quantity} ${unit} of ${item.name} and deducted the ingredients.`)
        onClose()
      }
    } catch {
      setError('Could not confirm the batch. Retry here or check stock history.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Make a batch of {item.name}</DialogTitle>
          <DialogDescription>Enter only the amount you just made. Ingredients scale with the saved recipe yield.</DialogDescription>
        </DialogHeader>
        {branches.length > 0 && (
          <div className="space-y-1">
            <Label htmlFor="prep-location">Made at</Label>
            <select id="prep-location" className="h-11 w-full rounded-md border bg-background px-3 text-sm"
              value={location} disabled={busy || !!review} onChange={event => setLocation(event.target.value)}>
              <option disabled value="">Choose a location</option>
              <option value="pool">{STORE_POOL_LABEL}</option>
              {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="prep-quantity">Quantity made ({unit})</Label>
          <Input id="prep-quantity" type="number" inputMode="decimal" min="0" step="0.0001"
            disabled={busy || !!review} value={amount} onChange={event => setAmount(event.target.value)} />
        </div>
        {review && (
          <div className="space-y-2 border-y py-3 text-sm">
            <p className="font-medium">Add {review.plan.quantity} {review.plan.unit} of {item.name}</p>
            <p>Deduct from this location</p>
            {review.plan.inputs.map(line => <p key={line.id}>−{line.quantity} {line.unit} {line.name}</p>)}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => {
            if (review) { setReview(null); setError('') } else onClose()
          }}>{review ? 'Edit batch' : 'Cancel'}</Button>
          <Button disabled={busy || !location || !(quantity > 0)} onClick={submit}>
            {busy ? 'Please wait…' : review ? 'Record batch' : 'Review batch'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
