/**
 * What a QA store contains. Pure data + pure builders (no I/O), so the
 * history generator and price maths are unit-tested
 * (`tests/unit/qa-store/qa-store-data.test.ts`).
 *
 * The menu is a typical Filipino carinderia-style restaurant so every report,
 * Boost idea and loyalty reward has realistic material: grouped variations,
 * legacy-style size choices, add-ons, a ₱0 inclusion, drinks, desserts.
 */
import type { ParsedMenuData } from '@/types/ai-menu-parser'

import { fakePhone, seededRandom } from './lib'

export const CATEGORIES = ['Rice Meals', 'Drinks', 'Sides', 'Desserts'] as const
export type CategoryName = (typeof CATEGORIES)[number]

export const MENU: ParsedMenuData = {
  categories: CATEGORIES.map((name) => ({ name })),
  items: [
    {
      name: 'Chicken Inasal',
      category: 'Rice Meals',
      price: 189,
      description: 'Grilled chicken with java rice and atchara.',
      variations: [
        { name: 'Size', isRequired: true, options: [{ name: 'Regular', priceModifier: 0 }, { name: 'Large', priceModifier: 40 }] },
        { name: 'Part', isRequired: true, options: [{ name: 'Paa (leg)', priceModifier: 0 }, { name: 'Pecho (breast)', priceModifier: 15 }] },
      ],
      addons: [{ name: 'Extra rice', price: 20 }, { name: 'Java sauce', price: 15 }],
    },
    { name: 'Pork Sisig', category: 'Rice Meals', price: 199, description: 'Sizzling sisig with egg on top.', addons: [{ name: 'Extra egg', price: 15 }, { name: 'Extra rice', price: 20 }] },
    { name: 'Beef Tapa', category: 'Rice Meals', price: 219, description: 'Tapsilog: tapa, garlic rice, fried egg.' },
    { name: 'Bangus Silog', category: 'Rice Meals', price: 179, description: 'Boneless milkfish, garlic rice, egg.' },
    {
      name: 'Iced Coffee',
      category: 'Drinks',
      price: 120,
      description: 'House blend over ice.',
      variations: [{ name: 'Size', isRequired: true, options: [{ name: '12 oz', priceModifier: 0 }, { name: '16 oz', priceModifier: 30 }] }],
      addons: [{ name: 'Extra shot', price: 25 }],
    },
    { name: 'Calamansi Juice', category: 'Drinks', price: 60 },
    { name: 'Mango Shake', category: 'Drinks', price: 110 },
    { name: 'Bottled Water', category: 'Drinks', price: 25 },
    { name: 'Fries', category: 'Sides', price: 80 },
    { name: 'Lumpia (5 pcs)', category: 'Sides', price: 95 },
    { name: 'Garlic Rice', category: 'Sides', price: 35 },
    { name: 'Atchara', category: 'Sides', price: 0, description: 'Served with every rice meal.' },
    { name: 'Halo-Halo', category: 'Desserts', price: 140 },
    { name: 'Leche Flan', category: 'Desserts', price: 85, description: 'Only a few made each day.' },
  ],
}

export const FEATURED = ['Chicken Inasal', 'Pork Sisig', 'Iced Coffee'] as const
/** Owner switched it off by hand ("Out today"). */
export const MANUALLY_SOLD_OUT = 'Halo-Halo'
/** Only 3 in stock at Branch A: sells out after a few orders, then auto-86. */
export const SCARCE_DISH = 'Leche Flan'
/** Branch B charges more for this dish (per-branch price). */
export const BRANCH_B_PRICE = { dish: 'Iced Coffee', price: 130 } as const

// ── Staff ───────────────────────────────────────────────────────────────────

export interface StaffSpec {
  key: 'manager' | 'cashier' | 'kitchen' | 'branch'
  label: string
  permissions: string[] | null
  branch: 'a' | 'b' | null
  proves: string
}

export const STAFF: readonly StaffSpec[] = [
  { key: 'manager', label: 'QA Manager', permissions: null, branch: null, proves: 'legacy full access (permissions null) — sees everything but owner-only screens' },
  { key: 'cashier', label: 'QA Cashier', permissions: ['pos', 'orders', 'tables', 'loyalty_redeem'], branch: null, proves: 'register + orders; Reports, costs, settings must be refused' },
  { key: 'kitchen', label: 'QA Kitchen', permissions: ['kitchen'], branch: null, proves: 'kitchen screen only; no money anywhere' },
  { key: 'branch', label: 'QA Branch B Lead', permissions: ['orders', 'pos', 'reports', 'inventory', 'menu'], branch: 'b', proves: 'branch-locked to Branch B: sees only Branch B orders, stock and sales' },
]

// ── Inventory ───────────────────────────────────────────────────────────────

export interface IngredientSpec {
  key: string
  name: string
  unit: 'pc' | 'g' | 'ml'
  unitCost: number
  reorderLevel: number
  /** Opening stock received at each branch. */
  stock: { a: number; b: number }
}

export const INGREDIENTS: readonly IngredientSpec[] = [
  { key: 'chicken', name: 'Chicken quarter', unit: 'pc', unitCost: 55, reorderLevel: 10, stock: { a: 60, b: 40 } },
  { key: 'sisig', name: 'Sisig mix', unit: 'g', unitCost: 0.35, reorderLevel: 1000, stock: { a: 6000, b: 4000 } },
  { key: 'beef', name: 'Beef tapa (marinated)', unit: 'g', unitCost: 0.6, reorderLevel: 1000, stock: { a: 5000, b: 3000 } },
  { key: 'rice', name: 'Rice', unit: 'g', unitCost: 0.06, reorderLevel: 5000, stock: { a: 30000, b: 20000 } },
  { key: 'coffee', name: 'Coffee beans', unit: 'g', unitCost: 1.2, reorderLevel: 300, stock: { a: 2000, b: 1500 } },
  { key: 'flan', name: 'Leche flan (tub)', unit: 'pc', unitCost: 30, reorderLevel: 2, stock: { a: 3, b: 0 } },
]

/** Dish → ingredient key → quantity per dish (stock unit). */
export const RECIPES: Readonly<Record<string, Record<string, number>>> = {
  'Chicken Inasal': { chicken: 1, rice: 200 },
  'Pork Sisig': { sisig: 150, rice: 200 },
  'Beef Tapa': { beef: 120, rice: 200 },
  'Bangus Silog': { rice: 200 },
  'Garlic Rice': { rice: 200 },
  'Iced Coffee': { coffee: 18 },
  'Leche Flan': { flan: 1 },
}

// ── Vouchers ────────────────────────────────────────────────────────────────

export interface VoucherSpec {
  key: string
  code: string
  name: string
  discountType: 'percent' | 'fixed'
  value: number
  maxDiscount: number | null
  minOrder: number
  unitLimit: number | null
  targetDish: string | null
}

export const VOUCHERS: readonly VoucherSpec[] = [
  { key: 'ten', code: 'QA10OFF', name: '10% off (max ₱100)', discountType: 'percent', value: 10, maxDiscount: 100, minOrder: 0, unitLimit: null, targetDish: null },
  { key: 'peso', code: 'QA50PESO', name: '₱50 off orders ₱300+', discountType: 'fixed', value: 50, maxDiscount: null, minOrder: 300, unitLimit: null, targetDish: null },
  { key: 'fries', code: 'QAHALFFRIES', name: '50% off ONE Fries', discountType: 'percent', value: 50, maxDiscount: null, minOrder: 0, unitLimit: 1, targetDish: 'Fries' },
]

// ── Order history ───────────────────────────────────────────────────────────

export const GUESTS = [
  { name: 'Juan Dela Cruz', phone: fakePhone(101) },
  { name: 'Maria Santos', phone: fakePhone(102) },
  { name: 'Pedro Reyes', phone: fakePhone(103) },
  { name: 'Ana Garcia', phone: fakePhone(104) },
  { name: 'Jose Mendoza', phone: fakePhone(105) },
  { name: 'Liza Bautista', phone: fakePhone(106) },
  { name: 'Carlo Villanueva', phone: fakePhone(107) },
  { name: 'Bea Fernandez', phone: fakePhone(108) },
] as const

export type OrderTypeKey = 'dine_in' | 'pickup' | 'delivery'
export type OrderStatus = 'pending' | 'confirmed' | 'preparing' | 'ready' | 'delivered' | 'cancelled'

export interface HistoryLine {
  dish: string
  category: CategoryName
  /** Unit price INCLUDING chosen options and add-ons. */
  unitPrice: number
  quantity: number
  variation: string | null
  addons: string[]
}

export interface HistoryOrder {
  n: number
  createdAt: string
  branch: 'a' | 'b'
  type: OrderTypeKey
  source: 'web' | 'pos'
  status: OrderStatus
  payment: 'cash' | 'gcash'
  paid: boolean
  guest: { name: string; phone: string } | null
  tableLabel: string | null
  deliveryFee: number
  lines: HistoryLine[]
  cancelReason: string | null
}

const DELIVERY_FEE = 49
const DAY_MS = 86_400_000
const MANILA_OFFSET_MS = 8 * 3_600_000

/** What a line costs, from the menu above (variation modifiers + add-ons). */
export function linePrice(dish: string, options: { variation?: string[]; addons?: string[] } = {}, branch: 'a' | 'b' = 'a'): number {
  const item = MENU.items.find((entry) => entry.name === dish)
  if (!item) throw new Error(`unknown dish ${dish}`)
  let price = branch === 'b' && dish === BRANCH_B_PRICE.dish ? BRANCH_B_PRICE.price : item.price
  for (const chosen of options.variation ?? []) {
    const option = item.variations?.flatMap((group) => group.options).find((entry) => entry.name === chosen)
    if (!option) throw new Error(`${dish} has no option ${chosen}`)
    price += option.priceModifier
  }
  for (const chosen of options.addons ?? []) {
    const addon = item.addons?.find((entry) => entry.name === chosen)
    if (!addon) throw new Error(`${dish} has no add-on ${chosen}`)
    price += addon.price
  }
  return price
}

function categoryOf(dish: string): CategoryName {
  const item = MENU.items.find((entry) => entry.name === dish)
  return (item?.category ?? 'Rice Meals') as CategoryName
}

/** The sellable dishes history draws from (never the ₱0 inclusion, the sold-out dish or the scarce one). */
const LINE_POOL: ReadonlyArray<{ dish: string; variation?: string[]; addons?: string[]; weight: number }> = [
  { dish: 'Chicken Inasal', variation: ['Regular', 'Paa (leg)'], weight: 6 },
  { dish: 'Chicken Inasal', variation: ['Large', 'Pecho (breast)'], addons: ['Java sauce'], weight: 3 },
  { dish: 'Pork Sisig', weight: 5 },
  { dish: 'Pork Sisig', addons: ['Extra egg'], weight: 2 },
  { dish: 'Beef Tapa', weight: 3 },
  { dish: 'Bangus Silog', weight: 2 },
  { dish: 'Iced Coffee', variation: ['12 oz'], weight: 4 },
  { dish: 'Iced Coffee', variation: ['16 oz'], addons: ['Extra shot'], weight: 2 },
  { dish: 'Calamansi Juice', weight: 3 },
  { dish: 'Mango Shake', weight: 2 },
  { dish: 'Bottled Water', weight: 2 },
  { dish: 'Fries', weight: 3 },
  { dish: 'Lumpia (5 pcs)', weight: 2 },
  { dish: 'Garlic Rice', weight: 2 },
]

function pick<T extends { weight: number }>(pool: readonly T[], r: () => number): T {
  const total = pool.reduce((sum, entry) => sum + entry.weight, 0)
  let roll = r() * total
  for (const entry of pool) {
    roll -= entry.weight
    if (roll <= 0) return entry
  }
  return pool[pool.length - 1]
}

/** Manila wall-clock day `daysAgo` at `hour:minute`, as an ISO instant. */
export function manilaInstant(now: Date, daysAgo: number, hour: number, minute: number): string {
  const manilaNow = new Date(now.getTime() + MANILA_OFFSET_MS)
  const day = Date.UTC(manilaNow.getUTCFullYear(), manilaNow.getUTCMonth(), manilaNow.getUTCDate()) - daysAgo * DAY_MS
  return new Date(day + (hour * 60 + minute) * 60_000 - MANILA_OFFSET_MS).toISOString()
}

/**
 * 14 days of believable orders, deterministic per store. Today's orders are
 * spread across the live statuses (so the queue, kitchen and "needs attention"
 * have work) and never placed in the future; older days are finished and paid,
 * with ~8% cancelled.
 */
export function buildHistory(slug: string, now = new Date(), days = 14): HistoryOrder[] {
  const r = seededRandom(`history:${slug}`)
  const orders: HistoryOrder[] = []
  const manilaHourNow = new Date(now.getTime() + MANILA_OFFSET_MS).getUTCHours()
  let n = 0
  for (let daysAgo = days - 1; daysAgo >= 0; daysAgo -= 1) {
    const isToday = daysAgo === 0
    const count = isToday ? 6 : 2 + Math.floor(r() * 3)
    for (let i = 0; i < count; i += 1) {
      n += 1
      // Today: hours up to "now" (at least one hour ago); earlier days: 10:00–20:59.
      const latest = isToday ? Math.max(0, manilaHourNow - 1) : 20
      const earliest = Math.min(10, latest)
      const hour = earliest + Math.floor(r() * (latest - earliest + 1))
      const minute = Math.floor(r() * 60)
      const createdAt = manilaInstant(now, daysAgo, hour, minute)
      const branch: 'a' | 'b' = r() < 0.6 ? 'a' : 'b'
      const typeRoll = r()
      const type: OrderTypeKey = typeRoll < 0.45 ? 'dine_in' : typeRoll < 0.8 ? 'pickup' : 'delivery'
      const source: 'web' | 'pos' = type === 'dine_in' && r() < 0.6 ? 'pos' : 'web'
      const isWalkIn = source === 'pos' && r() < 0.5
      const guest = isWalkIn ? null : GUESTS[Math.floor(r() * GUESTS.length)]
      const lineCount = 1 + Math.floor(r() * 3)
      const lines: HistoryLine[] = []
      for (let l = 0; l < lineCount; l += 1) {
        const entry = pick(LINE_POOL, r)
        const quantity = r() < 0.75 ? 1 : 2
        const same = lines.find((line) => line.dish === entry.dish && line.variation === (entry.variation?.join(', ') ?? null) && line.addons.join() === (entry.addons ?? []).join())
        if (same) {
          same.quantity += quantity
          continue
        }
        lines.push({
          dish: entry.dish,
          category: categoryOf(entry.dish),
          unitPrice: linePrice(entry.dish, { variation: entry.variation, addons: entry.addons }, branch),
          quantity,
          variation: entry.variation?.join(', ') ?? null,
          addons: entry.addons ?? [],
        })
      }
      let status: OrderStatus
      if (isToday) {
        const live: OrderStatus[] = ['pending', 'confirmed', 'preparing', 'ready', 'delivered', 'delivered']
        status = live[i % live.length]
      } else {
        status = r() < 0.08 ? 'cancelled' : 'delivered'
      }
      const payment: 'cash' | 'gcash' = r() < 0.65 ? 'cash' : 'gcash'
      orders.push({
        n,
        createdAt,
        branch,
        type,
        source,
        status,
        payment,
        paid: status === 'delivered',
        guest: guest ? { name: guest.name, phone: guest.phone } : null,
        tableLabel: type === 'dine_in' ? `T${1 + Math.floor(r() * 6)}` : null,
        deliveryFee: type === 'delivery' ? DELIVERY_FEE : 0,
        lines,
        cancelReason: status === 'cancelled' ? 'Guest changed their mind' : null,
      })
    }
  }
  return orders
}

export function orderSubtotal(order: Pick<HistoryOrder, 'lines'>): number {
  return order.lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0)
}

export function orderTotal(order: Pick<HistoryOrder, 'lines' | 'deliveryFee'>): number {
  return orderSubtotal(order) + order.deliveryFee
}
