'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { resolveBranchScope } from '@/lib/outlets/branch-scope'
import { requireGrant, PERMISSION_REFUSALS } from '@/lib/inventory/permission-gate'
import { runPrepBatch, type PrepInput, type PrepResult } from '@/lib/inventory/prep-batch'
import { verifyTenantAdmin } from '@/lib/admin-service'
import { ingredientsForCaller } from '@/lib/inventory/cost-visibility'
import {
  getUnits,
  seedDefaultUnits,
  createUnit,
  updateUnit,
  deleteUnit,
  type UnitInput,
} from '@/lib/inventory/units-service'
import {
  getIngredients,
  createIngredient,
  updateIngredient,
  deleteIngredient,
  previewIngredientDelete,
  type IngredientInput,
  type IngredientUpdateInput,
} from '@/lib/inventory/ingredients-service'
import {
  getRecipeForTarget,
  saveRecipeForTarget,
  deleteRecipeForTarget,
  type RecipeInput,
} from '@/lib/inventory/recipes-service'
import {
  recordStockMovement,
  getStockMovements,
  restoreOrderStock,
  type StockMovementInput,
} from '@/lib/inventory/stock-service'
import { getMenuItemCost } from '@/lib/inventory/costing-service'
import { setBranchReorderLevel } from '@/lib/inventory/branch-par-service'
import type { RecipeTarget } from '@/lib/inventory/recipe-target'

function zodErrorMessage(error: z.ZodError): string {
  return JSON.stringify(error.issues.map((err) => ({ path: err.path, message: err.message })))
}

function fail(error: unknown, fallback: string) {
  if (error instanceof z.ZodError) return { success: false as const, error: zodErrorMessage(error) }
  if (error instanceof Error) return { success: false as const, error: error.message }
  // A PostgREST refusal — an RLS policy, a missing column, a trigger's RAISE —
  // arrives as a plain object, not an Error. The merchant keeps the generic
  // line (no internal ids on screen); the code and message go to the server
  // log, which is the only place they can be read.
  console.error('[inventory] action failed', { fallback, error })
  return { success: false as const, error: fallback }
}

const inventoryPath = (slug: string) => `/${slug}/admin/inventory`

// ============================================
// Units
// ============================================

export async function getInventoryUnitsAction(tenantId: string) {
  try {
    return { success: true as const, data: await getUnits(tenantId) }
  } catch (error) {
    return fail(error, 'Failed to fetch units')
  }
}

export async function seedInventoryUnitsAction(tenantId: string, tenantSlug: string) {
  try {
    const data = await seedDefaultUnits(tenantId)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const, data }
  } catch (error) {
    return fail(error, 'Failed to seed units')
  }
}

export async function createInventoryUnitAction(
  tenantId: string,
  tenantSlug: string,
  input: UnitInput,
) {
  try {
    const data = await createUnit(tenantId, input)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const, data }
  } catch (error) {
    return fail(error, 'Failed to create unit')
  }
}

export async function updateInventoryUnitAction(
  unitId: string,
  tenantId: string,
  tenantSlug: string,
  input: UnitInput,
) {
  try {
    const data = await updateUnit(unitId, tenantId, input)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const, data }
  } catch (error) {
    return fail(error, 'Failed to update unit')
  }
}

export async function deleteInventoryUnitAction(unitId: string, tenantId: string, tenantSlug: string) {
  try {
    await deleteUnit(unitId, tenantId)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const }
  } catch (error) {
    return fail(error, 'Failed to delete unit')
  }
}

// ============================================
// Ingredients
// ============================================

/** The ingredient list; prices only for an account holding `costs` (Phase 0d). */
export async function getIngredientsAction(tenantId: string) {
  try {
    const { userRole } = await verifyTenantAdmin(tenantId, 'view')
    return { success: true as const, data: ingredientsForCaller(await getIngredients(tenantId), userRole) }
  } catch (error) {
    return fail(error, 'Failed to fetch ingredients')
  }
}

export async function createIngredientAction(
  tenantId: string,
  tenantSlug: string,
  input: IngredientInput,
) {
  try {
    const data = await createIngredient(tenantId, input)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const, data }
  } catch (error) {
    return fail(error, 'Failed to create ingredient')
  }
}

/**
 * Each changed field needs its own grant: the master `menu`, the price `costs`,
 * the reorder level `inventory`. A price or level left out stays as stored.
 */
export async function updateIngredientAction(
  ingredientId: string,
  tenantId: string,
  tenantSlug: string,
  input: IngredientUpdateInput,
) {
  try {
    const data = await updateIngredient(ingredientId, tenantId, input)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const, data }
  } catch (error) {
    return fail(error, 'Failed to update ingredient')
  }
}

export async function deleteIngredientAction(
  ingredientId: string,
  tenantId: string,
  tenantSlug: string,
) {
  try {
    const data = await deleteIngredient(ingredientId, tenantId)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const, data }
  } catch (error) {
    return fail(error, 'Failed to delete ingredient')
  }
}

export async function previewIngredientDeleteAction(ingredientId: string, tenantId: string) {
  try {
    return { success: true as const, data: await previewIngredientDelete(ingredientId, tenantId) }
  } catch (error) {
    return fail(error, 'We could not check this ingredient before deleting it')
  }
}

// ============================================
// Recipes (keyed by target — incl. modifier options)
// ============================================

/**
 * Recipe-derived cost of every costable target on one menu item, for the live
 * margin display in the product editor. Needs `costs` (checked in
 * `getMenuItemCost`); without it this returns the refusal sentence.
 */
export async function getMenuItemCostAction(tenantId: string, menuItemId: string) {
  try {
    return { success: true as const, data: await getMenuItemCost(tenantId, menuItemId) }
  } catch (error) {
    return fail(error, 'Failed to compute menu item cost')
  }
}

export async function getRecipeForTargetAction(tenantId: string, target: RecipeTarget) {
  try {
    return { success: true as const, data: await getRecipeForTarget(tenantId, target) }
  } catch (error) {
    return fail(error, 'Failed to fetch recipe')
  }
}

export async function saveRecipeForTargetAction(
  tenantId: string,
  tenantSlug: string,
  target: RecipeTarget,
  input: RecipeInput,
) {
  try {
    const data = await saveRecipeForTarget(tenantId, target, input)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const, data }
  } catch (error) {
    return fail(error, 'Failed to save recipe')
  }
}

export async function deleteRecipeForTargetAction(
  tenantId: string,
  tenantSlug: string,
  target: RecipeTarget,
) {
  try {
    await deleteRecipeForTarget(tenantId, target)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const }
  } catch (error) {
    return fail(error, 'Failed to delete recipe')
  }
}

// ============================================
// Stock movements (append-only ledger)
// ============================================

export async function prepBatchAction(tenantId: string, tenantSlug: string, input: PrepInput): Promise<PrepResult> {
  try {
    const { userRole } = await requireGrant(tenantId, 'inventory', 'create', PERMISSION_REFUSALS.recordStock)
    const result = await runPrepBatch(await createClient(), tenantId, resolveBranchScope(userRole), input)
    if ('balances' in result) revalidatePath(inventoryPath(tenantSlug))
    return result
  } catch {
    return { error: 'Could not confirm the batch. Retry here or check stock history.' }
  }
}

/**
 * Record one stock movement. Returns the item as it stands afterwards so the
 * caller shows the server's figure rather than guessing at the new total.
 */
export async function recordStockMovementAction(
  tenantId: string,
  tenantSlug: string,
  input: StockMovementInput,
) {
  try {
    const data = await recordStockMovement(tenantId, input)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const, data }
  } catch (error) {
    return fail(error, 'Failed to record stock movement')
  }
}

/**
 * Put a cancelled order's ingredients back on the shelf.
 *
 * For orders the web admin cancels outside `updateOrderStatus` — a Convex-held
 * order cancelled from the order sheet. Best-effort underneath, so this reports
 * success even when there is nothing to reverse: the cancellation itself has
 * already happened and must not be reported as failed.
 */
export async function restoreOrderStockAction(tenantId: string, orderId: string) {
  try {
    await restoreOrderStock(tenantId, orderId)
    return { success: true as const }
  } catch (error) {
    return fail(error, 'Failed to restore stock for the cancelled order')
  }
}

export async function getStockMovementsAction(tenantId: string, inventoryItemId: string) {
  try {
    return { success: true as const, data: await getStockMovements(tenantId, inventoryItemId) }
  } catch (error) {
    return fail(error, 'Failed to fetch stock history')
  }
}

/**
 * Set one branch's own reorder level for one ingredient.
 *
 * Zero clears the branch override and returns the branch to the store-wide
 * threshold, which is how `branchLevelInputs` already reads an unset branch.
 */
export async function setBranchReorderLevelAction(
  tenantId: string,
  tenantSlug: string,
  inventoryItemId: string,
  outletId: string | null,
  reorderLevel: number,
) {
  try {
    await setBranchReorderLevel(tenantId, inventoryItemId, outletId, reorderLevel)
    revalidatePath(inventoryPath(tenantSlug))
    return { success: true as const }
  } catch (error) {
    return fail(error, 'Failed to set the branch reorder level')
  }
}
