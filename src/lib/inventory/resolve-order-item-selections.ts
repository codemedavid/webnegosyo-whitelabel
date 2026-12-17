/**
 * Pure recovery of option and add-on IDs from saved `order_items` columns when
 * an order has no `_inventory_selections` snapshot in `customer_data`.
 *
 * POS orders and older checkout rows persist human-readable variation/add-on
 * snapshots (`variation_selections`, `variation`, `addon_details`, `addons`) on
 * `order_items` rather than option IDs. Matching those names unambiguously
 * against the dish's current menu catalog lets the server sweeper deduct
 * option/modifier recipes instead of falling back to base-only recipes.
 */

import type { DepletionOrderItem } from '@/lib/inventory/order-depletion'

export interface OrderVariationSelectionEntry {
  typeName?: string | null
  optionName?: string | null
}

export interface OrderAddonDetailEntry {
  name?: string | null
  quantity?: number | null
}

export interface SavedOrderItemRow {
  menu_item_id: string | null
  quantity: number
  variation?: string | null
  variation_selections?: unknown
  addons?: unknown
  addon_details?: unknown
}

export interface CatalogOptionLike {
  id?: unknown
  name?: unknown
}

export interface CatalogGroupLike {
  name?: unknown
  selection_mode?: unknown
  options?: unknown
}

export interface MenuItemOptionCatalogRow {
  id: string
  modifier_groups?: unknown
  variation_types?: unknown
  variations?: unknown
  addons?: unknown
}

function normalizeLabel(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function addIdToNameMap(map: Map<string, Set<string>>, rawName: unknown, rawId: unknown): void {
  const name = normalizeLabel(rawName)
  if (!name || typeof rawId !== 'string' || rawId === '') return
  const ids = map.get(name) ?? new Set<string>()
  ids.add(rawId)
  map.set(name, ids)
}

function uniqueIdFromSet(ids: ReadonlySet<string> | undefined): string | null {
  if (!ids || ids.size !== 1) return null
  return ids.values().next().value ?? null
}

interface DishOptionIndex {
  /** Group name -> Option name -> unique option IDs. */
  byGroupAndName: Map<string, Map<string, Set<string>>>
  /** Option name across variation sources -> unique option IDs. */
  variationByName: Map<string, Set<string>>
  /** Option/add-on name across modifier_groups and legacy addons -> unique IDs. */
  addonByName: Map<string, Set<string>>
}

function indexGroups(
  groups: unknown,
  byGroupAndName: Map<string, Map<string, Set<string>>>,
  variationByName: Map<string, Set<string>>,
  addonByName: Map<string, Set<string>>,
): void {
  if (!Array.isArray(groups)) return
  for (const rawGroup of groups) {
    if (!rawGroup || typeof rawGroup !== 'object') continue
    const group = rawGroup as CatalogGroupLike
    const groupName = normalizeLabel(group.name)
    if (!Array.isArray(group.options)) continue

    let groupMap = groupName ? byGroupAndName.get(groupName) : undefined
    if (groupName && !groupMap) {
      groupMap = new Map<string, Set<string>>()
      byGroupAndName.set(groupName, groupMap)
    }

    for (const rawOption of group.options) {
      if (!rawOption || typeof rawOption !== 'object') continue
      const opt = rawOption as CatalogOptionLike
      if (groupMap) addIdToNameMap(groupMap, opt.name, opt.id)
      addIdToNameMap(variationByName, opt.name, opt.id)
      addIdToNameMap(addonByName, opt.name, opt.id)
    }
  }
}

function buildDishOptionIndex(catalog: MenuItemOptionCatalogRow): DishOptionIndex {
  const byGroupAndName = new Map<string, Map<string, Set<string>>>()
  const variationByName = new Map<string, Set<string>>()
  const addonByName = new Map<string, Set<string>>()

  // Modifier groups first, then variation_types, matching option-resolution precedence.
  indexGroups(catalog.modifier_groups, byGroupAndName, variationByName, addonByName)
  indexGroups(catalog.variation_types, byGroupAndName, variationByName, addonByName)

  if (Array.isArray(catalog.variations)) {
    for (const rawVariation of catalog.variations) {
      if (!rawVariation || typeof rawVariation !== 'object') continue
      const entry = rawVariation as CatalogOptionLike
      addIdToNameMap(variationByName, entry.name, entry.id)
    }
  }

  if (Array.isArray(catalog.addons)) {
    for (const rawAddon of catalog.addons) {
      if (!rawAddon || typeof rawAddon !== 'object') continue
      const entry = rawAddon as CatalogOptionLike
      addIdToNameMap(addonByName, entry.name, entry.id)
    }
  }

  return { byGroupAndName, variationByName, addonByName }
}

/** Whether a saved `order_items` row carries any variation or add-on metadata. */
export function orderItemHasSelectionMetadata(row: Partial<SavedOrderItemRow>): boolean {
  if (typeof row.variation === 'string' && row.variation.trim() !== '') return true
  if (Array.isArray(row.variation_selections) && row.variation_selections.length > 0) return true
  if (Array.isArray(row.addons) && row.addons.length > 0) return true
  if (Array.isArray(row.addon_details) && row.addon_details.length > 0) return true
  return false
}

function resolveVariationOptionIds(row: SavedOrderItemRow, index: DishOptionIndex): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  const pushUnique = (id: string | null) => {
    if (!id || seen.has(id)) return
    seen.add(id)
    ids.push(id)
  }

  if (Array.isArray(row.variation_selections) && row.variation_selections.length > 0) {
    for (const rawEntry of row.variation_selections) {
      if (!rawEntry || typeof rawEntry !== 'object') continue
      const entry = rawEntry as OrderVariationSelectionEntry
      const groupName = normalizeLabel(entry.typeName)
      const optionName = normalizeLabel(entry.optionName)
      if (!optionName) continue
      const groupMatch = groupName ? uniqueIdFromSet(index.byGroupAndName.get(groupName)?.get(optionName)) : null
      pushUnique(groupMatch ?? uniqueIdFromSet(index.variationByName.get(optionName)))
    }
    return ids
  }

  if (typeof row.variation === 'string' && row.variation.trim() !== '') {
    for (const part of row.variation.split(',')) {
      const optionName = normalizeLabel(part)
      if (!optionName) continue
      pushUnique(uniqueIdFromSet(index.variationByName.get(optionName)))
    }
  }

  return ids
}

const ADDON_PORTION_SUFFIX_RE = /^(.*?)\s*[×x]\s*(\d+)\s*$/i

function parseAddonLabel(rawLabel: string): { name: string; quantity: number } {
  const trimmed = rawLabel.trim()
  const match = ADDON_PORTION_SUFFIX_RE.exec(trimmed)
  if (!match) return { name: normalizeLabel(trimmed), quantity: 1 }
  const quantity = Number(match[2])
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { name: normalizeLabel(trimmed), quantity: 1 }
  }
  return { name: normalizeLabel(match[1]), quantity }
}

function resolveAddonSelections(
  row: SavedOrderItemRow,
  index: DishOptionIndex,
): { addonIds: string[]; addonQuantities?: Record<string, number> } {
  const addonIds: string[] = []
  const counts = new Map<string, number>()

  const recordAddon = (id: string | null, rawQty: unknown) => {
    if (!id) return
    const qty = Number(rawQty)
    const normalizedQty = Number.isInteger(qty) && qty > 0 ? qty : 1
    if (!counts.has(id)) addonIds.push(id)
    counts.set(id, (counts.get(id) ?? 0) + normalizedQty)
  }

  if (Array.isArray(row.addon_details) && row.addon_details.length > 0) {
    for (const rawEntry of row.addon_details) {
      if (!rawEntry || typeof rawEntry !== 'object') continue
      const entry = rawEntry as OrderAddonDetailEntry
      const name = normalizeLabel(entry.name)
      if (!name) continue
      recordAddon(uniqueIdFromSet(index.addonByName.get(name)), entry.quantity ?? 1)
    }
  } else if (Array.isArray(row.addons) && row.addons.length > 0) {
    for (const rawLabel of row.addons) {
      if (typeof rawLabel !== 'string') continue
      const parsed = parseAddonLabel(rawLabel)
      if (!parsed.name) continue
      recordAddon(uniqueIdFromSet(index.addonByName.get(parsed.name)), parsed.quantity)
    }
  }

  const addonQuantities: Record<string, number> = {}
  for (const [id, totalQty] of counts) {
    if (totalQty > 1) addonQuantities[id] = totalQty
  }

  return Object.keys(addonQuantities).length > 0
    ? { addonIds, addonQuantities }
    : { addonIds }
}

/**
 * Resolve saved `order_items` rows into `DepletionOrderItem`s using the dish
 * option catalog when available. Lines stay unmerged and invalid lines drop.
 */
export function resolveOrderItemSelections(
  rows: readonly SavedOrderItemRow[],
  catalogByMenuItemId: ReadonlyMap<string, MenuItemOptionCatalogRow>,
): DepletionOrderItem[] {
  const indexCache = new Map<string, DishOptionIndex>()

  return rows.flatMap((row): DepletionOrderItem[] => {
    if (typeof row.menu_item_id !== 'string' || row.menu_item_id === '') return []
    const quantity = Number(row.quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) return []

    const catalog = catalogByMenuItemId.get(row.menu_item_id)
    if (!catalog) {
      return [{ menuItemId: row.menu_item_id, quantity }]
    }

    let index = indexCache.get(row.menu_item_id)
    if (!index) {
      index = buildDishOptionIndex(catalog)
      indexCache.set(row.menu_item_id, index)
    }

    const optionIds = resolveVariationOptionIds(row, index)
    const { addonIds, addonQuantities } = resolveAddonSelections(row, index)
    if (optionIds.length === 0 && addonIds.length === 0) {
      return [{ menuItemId: row.menu_item_id, quantity }]
    }

    const modifierOptionIds = [...new Set([...optionIds, ...addonIds])]
    return [{
      menuItemId: row.menu_item_id,
      quantity,
      optionIds,
      addonIds,
      modifierOptionIds,
      ...(addonQuantities ? { addonQuantities } : {}),
    }]
  })
}
