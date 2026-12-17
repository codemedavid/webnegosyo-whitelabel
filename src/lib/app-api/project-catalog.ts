import { createHash } from 'node:crypto'
import {
  appCheckoutQuestionSchema,
  appCategorySchema,
  appMenuItemSchema,
  appOrderTypeSchema,
  appOutletSchema,
  appPaymentMethodSchema,
  type AppCatalog,
  type AppCheckoutQuestion,
  type AppQuestionType,
  type AppCategory,
  type AppMenuItem,
  type AppModifierGroup,
  type AppOrderType,
  type AppOutlet,
  type AppPaymentMethod,
} from '@/lib/app-contract'
import { alcoholItemIds, NO_MENU_RULES, type AppMenuRules } from '@/lib/app-store-listing/alcohol'
import { getEffectiveItemPrice } from '@/lib/cart-utils'
import { ANSWER_KEYS_THE_SERVER_CANNOT_SEE } from '@/lib/checkout/required-answers'
import { questionRole } from '@/lib/checkout/question-roles'
import { isMenuItemOrderable } from '@/lib/menu-item-availability'
import { isOptionAvailable } from '@/lib/modifier-groups'
import type { LinkedItemSnapshot } from '@/lib/modifier-linked-options'
import { isOrderTypeKind } from '@/lib/order-types/order-type-kinds'
import { buildOutletMenuIndex, resolveMenuForOutlet, type OutletMenuOverrideRow } from '@/lib/outlets/outlet-menu-overrides'
import type { Category, MenuItem, ModifierGroup, OrderType, Outlet, PaymentMethod } from '@/lib/app-api/store-types'
import { appModifierGroups, groupSelectLimits, linkedItemsAtBranch, modifierGroupsFor } from './item-modifier-groups'

/**
 * `/api/app/v1/catalog`: the menu as the customer app shows it, projected from
 * the SAME reads the web storefront and checkout use, so the app and the web
 * never disagree about a price, an option or an order type.
 *
 * Group and option ids are the web's own (including the normaliser's
 * `legacy-variations` / `legacy-addons`), so an app order's picks map straight
 * back onto the web's pricing when the server reprices it.
 */

type AppPairing = AppCatalog['pairings'][number]

export interface PaymentMethodRow extends Pick<PaymentMethod, 'id' | 'name' | 'details' | 'require_payment_proof' | 'skip_payment_details'> {
  payment_method_order_types?: ReadonlyArray<{ order_type_id: string | null }> | null
}

export interface ComplementaryPairRow {
  source_item_id: string
  target_item_id: string
  display_order: number | null
}

/** A `customer_form_fields` row as `readCheckoutQuestions` returns it. */
export interface CheckoutQuestionRow {
  id: string
  order_type_id: string | null
  field_name: string | null
  field_label: string | null
  field_type: string | null
  is_required: boolean | null
  placeholder: string | null
  options: unknown
  order_index: number | null
}

export interface AppCatalogInput {
  tenant: Record<string, unknown>
  categories: readonly Category[]
  menuItems: readonly MenuItem[]
  orderTypes: readonly OrderType[]
  outlets: readonly Outlet[]
  outletOverrides: readonly OutletMenuOverrideRow[]
  /** Price and list the menu for this branch; null = the store-wide menu. */
  outletId: string | null
  paymentMethods: readonly PaymentMethodRow[]
  pairs: readonly ComplementaryPairRow[]
  /** The store's checkout questions (every order type); none = the app asks nothing extra. */
  questions?: readonly CheckoutQuestionRow[]
  /** App Studio's corrections to the alcohol filter (alcohol is never in the app); absent = none. */
  menuRules?: AppMenuRules
}

/** The menu without alcohol: the store apps are rated 4+ (owner, 2026-11-13). Linked options lose it too. */
export function withoutAlcohol<T extends Pick<MenuItem, 'id' | 'name' | 'category_id'>>(
  items: readonly T[],
  categories: readonly Pick<Category, 'id' | 'name'>[],
  rules: AppMenuRules = NO_MENU_RULES,
): T[] {
  const hidden = alcoholItemIds(
    items.map((item) => ({ id: item.id, name: item.name, categoryId: item.category_id })),
    categories,
    rules,
  )
  return hidden.size === 0 ? [...items] : items.filter((item) => !hidden.has(item.id))
}

const BADGE_MAX = 24
const INSTRUCTIONS_MAX = 2000
const PAIRINGS_PER_ITEM = 6

const httpsOrNull = (value: string | null | undefined): string | null =>
  typeof value === 'string' && value.startsWith('https://') ? value : null

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/**
 * Options without a name can't be shown to a customer (13 platform stores
 * carry one, 2026-11-12), so they are left out instead of failing the whole
 * catalog in the app's contract check.
 */
function projectGroup(group: ModifierGroup): AppModifierGroup {
  return {
    id: group.id,
    name: trimmed(group.name),
    selectionMode: group.selection_mode ?? 'choice',
    ...groupSelectLimits(group),
    options: group.options.flatMap((option) => {
      const name = trimmed(option.name)
      if (!name) return []
      return [{
        id: option.id,
        name,
        priceDelta: option.price_modifier ?? 0,
        imageUrl: httpsOrNull(option.image_url),
        isDefault: option.is_default === true,
        isAvailable: isOptionAvailable(option),
      }]
    }),
  }
}

/**
 * A group left with nothing to pick disappears; if it had to be answered, the
 * dish can't be ordered from the app, so it shows as unavailable.
 */
function shownGroups(groups: readonly AppModifierGroup[]): { groups: AppModifierGroup[]; isAnswerable: boolean } {
  const isAnswerable = groups.every((group) => group.minSelect === 0 || group.options.some((option) => option.isAvailable))
  return { groups: groups.filter((group) => group.options.length > 0), isAnswerable }
}

/**
 * The last guard before the wire: one malformed row (a blank name, a bad
 * price) drops only itself, never the whole menu the app checks it against.
 */
function keepValid<T>(rows: readonly T[], schema: { safeParse(value: unknown): { success: boolean } }, kind: string, tenantId: unknown): T[] {
  const kept = rows.filter((row) => schema.safeParse(row).success)
  if (kept.length < rows.length) {
    console.error('[app-api:catalog] dropped rows that fail the app contract', { tenantId, kind, dropped: rows.length - kept.length })
  }
  return kept
}

function projectItem(
  item: MenuItem,
  category: Category | undefined,
  input: AppCatalogInput,
  linked: ReadonlyMap<string, LinkedItemSnapshot>,
): AppMenuItem {
  const price = getEffectiveItemPrice(item)
  const { groups, isAnswerable } = shownGroups(appModifierGroups(item, category, input.tenant, linked).map(projectGroup))
  const badge = input.tenant.menu_engineering_enabled === true && item.badge_text ? item.badge_text.slice(0, BADGE_MAX) : null
  return {
    id: item.id,
    categoryId: item.category_id,
    name: item.name,
    description: item.description ?? '',
    price,
    compareAtPrice: price < item.price ? item.price : null,
    imageUrl: httpsOrNull(item.image_url),
    badge,
    isAvailable: isMenuItemOrderable(item) && isAnswerable,
    isFeatured: item.is_featured === true,
    modifierGroups: groups,
  }
}

function projectOrderTypes(orderTypes: readonly OrderType[]): AppOrderType[] {
  return orderTypes.flatMap((orderType) => {
    if (!isOrderTypeKind(orderType.type)) return []
    const minimum = Number(orderType.minimum_order_amount ?? 0)
    return [{ id: orderType.id, kind: orderType.type, name: orderType.name, minimumOrder: Number.isFinite(minimum) && minimum > 0 ? minimum : 0 }]
  })
}

function projectOutlets(outlets: readonly Outlet[]): AppOutlet[] {
  return outlets.map((outlet) => ({
    id: outlet.id,
    name: outlet.name,
    address: outlet.address ?? null,
    imageUrl: httpsOrNull(outlet.image_url),
    latitude: typeof outlet.latitude === 'number' ? outlet.latitude : null,
    longitude: typeof outlet.longitude === 'number' ? outlet.longitude : null,
    supportsPickup: outlet.supports_pickup === true,
    supportsDelivery: outlet.supports_delivery === true,
    supportsDineIn: outlet.supports_dine_in === true,
  }))
}

/**
 * No method is marked "online" yet (PayMongo is Phase 6). `skip_payment_details`
 * without a proof requirement is how the web marks cash-like methods; the name
 * is never used to guess.
 */
function projectPaymentMethods(rows: readonly PaymentMethodRow[]): AppPaymentMethod[] {
  return rows.map((row) => {
    const requiresProof = row.require_payment_proof === true
    const details = row.details?.trim()
    return {
      id: row.id,
      name: row.name,
      kind: row.skip_payment_details === true && !requiresProof ? 'cash' : 'manual',
      instructions: details ? details.slice(0, INSTRUCTIONS_MAX) : null,
      requiresProof,
      orderTypeIds: (row.payment_method_order_types ?? []).flatMap((link) => (link.order_type_id ? [link.order_type_id] : [])),
    }
  })
}

function projectPairings(pairs: readonly ComplementaryPairRow[], onMenu: ReadonlySet<string>): AppPairing[] {
  const sorted = [...pairs].sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
  const bySource = new Map<string, string[]>()
  for (const pair of sorted) {
    if (!onMenu.has(pair.source_item_id) || !onMenu.has(pair.target_item_id) || pair.source_item_id === pair.target_item_id) continue
    const targets = bySource.get(pair.source_item_id) ?? []
    if (targets.length < PAIRINGS_PER_ITEM && !targets.includes(pair.target_item_id)) bySource.set(pair.source_item_id, [...targets, pair.target_item_id])
  }
  return [...bySource.entries()].map(([sourceItemId, targetItemIds]) => ({ sourceItemId, targetItemIds }))
}

const QUESTION_TEXT_MAX = 200
const QUESTION_OPTIONS_MAX = 50
/** Keys the app's order path writes itself (beside the role questions it answers). */
const APP_WRITTEN_KEYS: ReadonlySet<string> = new Set(['delivery_lat', 'delivery_lng'])
const PLAIN_TYPES: ReadonlySet<string> = new Set(['text', 'textarea', 'number', 'email', 'phone', 'checkbox', 'date'])

function questionOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const options = raw.flatMap((option) => (typeof option === 'string' && option.trim() ? [option.trim().slice(0, QUESTION_TEXT_MAX)] : []))
  return [...new Set(options)].slice(0, QUESTION_OPTIONS_MAX)
}

/** Dropdowns and buttons are one "pick one" in the app; one with nothing to pick, or a type the app doesn't know, is text. */
function questionType(fieldType: string | null, options: readonly string[]): AppQuestionType {
  if (fieldType === 'select' || fieldType === 'choice') return options.length > 0 ? 'choice' : 'text'
  return fieldType && PLAIN_TYPES.has(fieldType) ? (fieldType as AppQuestionType) : 'text'
}

/**
 * The questions the app asks, per order type on offer, in form order. Name,
 * phone and address questions (any spelling, `question-roles.ts`) are
 * answered by the server from the session and the picked place; keys the
 * server owns or the app path writes itself are never asked.
 */
export function projectQuestions(rows: readonly CheckoutQuestionRow[], orderTypeIds: ReadonlySet<string>): AppCheckoutQuestion[] {
  const ordered = [...rows].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
  return ordered.flatMap((row): AppCheckoutQuestion[] => {
    const name = row.field_name ?? ''
    if (!row.order_type_id || !orderTypeIds.has(row.order_type_id) || name.trim() === '') return []
    if (ANSWER_KEYS_THE_SERVER_CANNOT_SEE.has(name) || APP_WRITTEN_KEYS.has(name)) return []
    const role = questionRole(name)
    if (role === 'name' || role === 'phone' || role === 'address') return []
    const options = questionOptions(row.options)
    const type = questionType(row.field_type, options)
    return [{
      id: row.id,
      orderTypeId: row.order_type_id,
      name,
      label: (trimmed(row.field_label) || name.trim()).slice(0, QUESTION_TEXT_MAX),
      type,
      isRequired: row.is_required === true,
      placeholder: trimmed(row.placeholder).slice(0, QUESTION_TEXT_MAX) || null,
      options: type === 'choice' ? options : [],
    }]
  })
}

function versionOf(content: Omit<AppCatalog, 'version'>): string {
  return `cat-${createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16)}`
}

export function projectAppCatalog(input: AppCatalogInput): AppCatalog {
  const categoriesById = new Map(input.categories.filter((c) => c.is_active).map((c) => [c.id, c]))
  const menuItems = withoutAlcohol(input.menuItems, input.categories, input.menuRules)
  // Presell dishes need a date picked from their allocation, which the app can't do yet.
  const sellable = menuItems.filter((item) => categoriesById.has(item.category_id) && item.presell_enabled !== true)
  const branchIndex = buildOutletMenuIndex(input.outletOverrides)
  const branchMenu = resolveMenuForOutlet(sellable, branchIndex, input.outletId)

  // Linked options take the branch's price and availability too (an unlisted dish resolves as unavailable).
  const linked = linkedItemsAtBranch(
    branchMenu.map((item) => modifierGroupsFor(item, categoriesById.get(item.category_id), input.tenant)),
    menuItems,
    branchIndex,
    input.outletId,
  )

  const tenantId = input.tenant.id
  const projectedCategories: AppCategory[] = input.categories
    .filter((category) => categoriesById.has(category.id))
    .map((category) => ({ id: category.id, name: trimmed(category.name), description: category.description?.trim() || null, imageUrl: null }))
  const shownCategories = new Set(keepValid(projectedCategories, appCategorySchema, 'category', tenantId).map((category) => category.id))
  const items = keepValid(
    branchMenu
      .filter((item) => shownCategories.has(item.category_id))
      .map((item) => projectItem(item, categoriesById.get(item.category_id), input, linked)),
    appMenuItemSchema,
    'item',
    tenantId,
  )
  const used = new Set(items.map((item) => item.categoryId))
  const categories = projectedCategories.filter((category) => used.has(category.id))

  const orderTypes = keepValid(projectOrderTypes(input.orderTypes), appOrderTypeSchema, 'order type', tenantId)
  const content = {
    categories,
    items,
    orderTypes,
    outlets: keepValid(projectOutlets(input.outlets), appOutletSchema, 'outlet', tenantId),
    pairings: projectPairings(input.pairs, new Set(items.map((item) => item.id))),
    paymentMethods: keepValid(projectPaymentMethods(input.paymentMethods), appPaymentMethodSchema, 'payment method', tenantId),
    questions: keepValid(
      projectQuestions(input.questions ?? [], new Set(orderTypes.map((orderType) => orderType.id))),
      appCheckoutQuestionSchema,
      'checkout question',
      tenantId,
    ),
  }
  return { version: versionOf(content), ...content }
}
