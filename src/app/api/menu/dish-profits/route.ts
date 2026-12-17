import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCachedTenantById } from '@/lib/cache'
import { readDishListProfits } from '@/lib/inventory/dish-list-profit-read'
import { defineRoute } from '@/platform/http/define-route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/menu/dish-profits?tenantId=<store id>
 *
 * What every dish earns (smallest size), for the merchant app's Products list —
 * the same figures web menu management shows (`dish-list-profit.ts`), so the
 * app reuses the web's recipe costing instead of keeping a second copy.
 * Cookie session or the app's Bearer token; the reads run as the caller (RLS).
 *
 *   200 { success: true, data: { profits: { [menuItemId]: DishListProfit } } }
 *   400 / 401 / 403 / 429 / 500
 */

const NO_STORE = { 'Cache-Control': 'private, no-store' }

export const GET = defineRoute({
  // Profit is a cost figure: `costs`, never `menu` (a cook editing recipes has
  // no claim on the margins).
  auth: { kind: 'staff', permission: 'costs', branch: 'any', access: 'view', storeClaim: ({ query }) => query.tenantId },
  rateLimit: { bucket: 'dish-profits-read', per: 'user', max: 60, window: '1m' },
  query: z.object({ tenantId: z.string().uuid() }),
  handler: async ({ tenant }) => {
    const store = await getCachedTenantById(tenant)
    if (!store) return NextResponse.json({ success: false, error: 'Store not found.' }, { status: 404, headers: NO_STORE })
    const profits = await readDishListProfits({ id: store.id, inventory_enabled: store.inventory_enabled })
    // null = the database refused the costs read even though the key check
    // passed (registries out of step): answer as a refusal, never as ₱0 costs.
    if (profits === null) {
      return NextResponse.json({ success: false, error: 'You do not have permission to see costs.' }, { status: 403, headers: NO_STORE })
    }
    return NextResponse.json({ success: true, data: { profits } }, { headers: NO_STORE })
  },
})
