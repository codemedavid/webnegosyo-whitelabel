import { z } from 'zod'
import type { Database } from '@/types/database'
import type { createClient } from '@/lib/supabase/server'
import { resolveMovementBranch } from '@/lib/inventory/branch-stock-view'
import type { BranchScope } from '@/lib/outlets/branch-scope'
import { invalidateStockCeilings } from '@/lib/inventory/ceilings-cache'
import { notifyStockLevelChanges } from '@/lib/inventory/stock-service'

const planSchema = z.object({
  item: z.string().uuid(),
  outlet: z.string().uuid().nullable(),
  quantity: z.number().positive(),
  unitId: z.string().uuid(),
  unit: z.string(),
  inputs: z.array(z.object({
    id: z.string().uuid(), name: z.string(), quantity: z.number().positive(),
    unitId: z.string().uuid(), unit: z.string(),
  })).nonempty(),
})

const batchSchema = z.object({
  inventory_item_id: z.string().uuid(),
  outletId: z.string().uuid().nullable(),
  quantity: z.number().positive(),
  requestId: z.string().uuid().optional(),
  expected: planSchema.optional(),
}).refine(v => Boolean(v.requestId) === Boolean(v.expected))

export type PrepPlan = z.infer<typeof planSchema>
export type PrepInput = z.infer<typeof batchSchema>
export type PrepResult = { plan: PrepPlan } | { balances: Record<string, number> } | { error: string }

/** Both clients use the caller's session. The RPC recomputes the plan under
 * lock and refuses a stale preview before writing any of its movements. */
export async function runPrepBatch(
  client: Awaited<ReturnType<typeof createClient>>,
  tenantId: string,
  scope: BranchScope,
  input: unknown,
): Promise<PrepResult> {
  const parsed = batchSchema.safeParse(input)
  if (!parsed.success) return { error: 'Check the quantity and review the batch again.' }
  const { inventory_item_id: item, quantity, outletId, requestId, expected } = parsed.data
  const outlet = resolveMovementBranch(outletId, scope)
  // Supabase's generator types nullable UUID arguments as strings.
  const args = {
    p_tenant: tenantId, p_item: item, p_outlet: outlet, p_quantity: quantity,
    p_request_id: requestId ?? null, p_expected: expected ?? null,
  } as Database['public']['Functions']['inventory_prep_batch']['Args']
  const { data, error } = await client.rpc('inventory_prep_batch', args)
  if (error) {
    if (error.code === 'P0001') return { error: error.message }
    if (error.code === '42501') return { error: 'Check your inventory access at this location.' }
    throw error
  }
  if (!expected) return { plan: planSchema.parse(data) }
  const receipt = z.object({ recorded: z.literal(true), retry: z.boolean().optional() }).parse(data)
  await invalidateStockCeilings(tenantId)

  const deltas = new Map(expected.inputs.map(line => [line.id, -line.quantity]))
  deltas.set(item, quantity)
  const ids = [...deltas.keys()]
  const { data: rows, error: readError } = await client.from('inventory_items')
    .select('id,name,current_qty,reorder_level,is_active').eq('tenant_id', tenantId).in('id', ids)
  if (readError || !rows || rows.length !== ids.length) throw new Error('Check stock history to confirm this batch.')
  if (!receipt.retry) {
    await notifyStockLevelChanges(tenantId, rows, deltas, outlet)
  }
  if (scope.kind === 'all') return { balances: Object.fromEntries(rows.map(r => [r.id, r.current_qty])) }
  const shelf = await client.from('inventory_stock').select('inventory_item_id, current_qty')
    .eq('tenant_id', tenantId).eq('outlet_id', scope.outletId).in('inventory_item_id', ids)
  if (shelf.error || shelf.data.length !== ids.length) throw new Error('Check stock history to confirm this batch.')
  return { balances: Object.fromEntries(shelf.data.map(r => [r.inventory_item_id, r.current_qty])) }
}
