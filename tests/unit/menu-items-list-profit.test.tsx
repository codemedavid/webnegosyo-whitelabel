/**
 * The menu list shows what each dish earns (owner request, 2026-11-26), from
 * the figures the page read for an account holding `costs`. No figures handed
 * in = nothing shown: an account without `costs` never sees a peso of cost.
 */

import { render, screen } from '@testing-library/react'
import { MenuItemsList } from '@/components/admin/menu-items-list'
import type { DishListProfit } from '@/lib/inventory/dish-list-profit'
import type { Category, MenuItem } from '@/types/database'

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }))
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))
jest.mock('@/app/actions/menu-items', () => ({
  deleteMenuItemAction: jest.fn(),
  toggleAvailabilityAction: jest.fn(),
  setDishAvailabilityAction: jest.fn(),
}))

function item(overrides: Partial<MenuItem>): MenuItem {
  return {
    id: 'item-1', tenant_id: 't1', category_id: 'cat-1', name: 'Lechon Kawali', description: '',
    price: 280, image_url: '', is_available: true, is_featured: false, order: 0, ...overrides,
  } as MenuItem
}

const CATEGORIES: Category[] = [{ id: 'cat-1', tenant_id: 't1', name: 'Mains', order: 0 } as Category]

function profit(overrides: Partial<DishListProfit> = {}): DishListProfit {
  return { price: 280, cost: 98, profit: 182, marginPercent: 65, isFrom: false, source: 'recipe', ...overrides }
}

/** Each dish's profit line (it carries the full sentence in its title). */
const profitLines = () => screen.queryAllByTitle(/^Sells for/)

function renderList(items: MenuItem[], profits: Record<string, DishListProfit> | null) {
  render(<MenuItemsList items={items} categories={CATEGORIES} tenantSlug="cafe" tenantId="t1" profits={profits} />)
}

describe('profit on the menu list', () => {
  it('shows the profit and margin under the price', () => {
    renderList([item({ id: 'item-1' })], { 'item-1': profit() })

    const [line] = profitLines()
    expect(line).toHaveTextContent('₱182 profit · 65%')
    expect(line).toHaveAttribute('title', expect.stringContaining('costs ₱98.00 (recipe cost)'))
    expect(line.className).toMatch(/emerald/)
  })

  it('says "from" for the smallest size of a dish with sizes', () => {
    renderList([item({ id: 'item-1' })], { 'item-1': profit({ isFrom: true, marginPercent: 40, profit: 112 }) })

    const [line] = profitLines()
    expect(line).toHaveTextContent('from ₱112 profit · 40%')
    expect(line).toHaveAttribute('title', expect.stringContaining('smallest size'))
  })

  it('keeps centavos when there are any', () => {
    renderList([item({ id: 'item-1' })], { 'item-1': profit({ profit: 37.5 }) })

    expect(profitLines()[0]).toHaveTextContent('₱37.50 profit · 65%')
  })

  it('colours a thin margin and a loss', () => {
    renderList([item({ id: 'a', name: 'A' }), item({ id: 'b', name: 'B' })], {
      a: profit({ marginPercent: 35 }),
      b: profit({ marginPercent: -10, profit: -28 }),
    })

    const [thin, loss] = profitLines()
    expect(thin).toHaveTextContent('· 35%')
    expect(thin.className).toMatch(/amber/)
    expect(loss).toHaveTextContent('-₱28 profit · -10%')
    expect(loss.className).toMatch(/destructive/)
  })

  it('shows nothing for a dish without a known cost', () => {
    renderList([item({ id: 'item-1' }), item({ id: 'item-2', name: 'Halo-halo' })], { 'item-1': profit() })

    expect(profitLines()).toHaveLength(1)
  })

  it('shows no figures at all without profits (no costs key, or the read failed)', () => {
    renderList([item({ id: 'item-1' })], null)

    expect(profitLines()).toHaveLength(0)
    expect(document.body).not.toHaveTextContent(/profit/)
  })
})
