/**
 * Phase 3 — attaching a recipe to a prep ingredient from the inventory manager.
 *
 * "Prep item (made in-house)" was a checkbox with nowhere to go: it set a flag
 * and showed a badge, but there was no way to say what the prep is made of. The
 * costing core has read prep recipes since Phase 0; this is the missing door.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import type { InventoryItem, InventoryUnitRow } from '@/types/database'
import { InventoryManager } from '@/components/admin/inventory-manager'
import { FULL_INVENTORY_ACCESS } from '@/components/admin/inventory-manager/inventory-access'

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }))

jest.mock('@/components/admin/recipe-editor', () => ({
  RecipeEditor: ({ target, label }: { target: unknown; label?: string }) => (
    <div data-testid="recipe-editor" data-target={JSON.stringify(target)}>
      {label}
    </div>
  ),
}))

jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))

const GRAM: InventoryUnitRow = {
  id: 'u-gram', tenant_id: 't1', name: 'Gram', abbreviation: 'g', dimension: 'weight',
  to_base_factor: 1, is_base: true, is_active: true, created_at: '', updated_at: '',
}

const baseItem = (over: Partial<InventoryItem>): InventoryItem => ({
  id: 'i1', tenant_id: 't1', name: 'Flour', sku: null, category: null,
  stock_unit_id: 'u-gram', unit_cost: 0.05, is_prep: false, image_url: null,
  current_qty: 0, reorder_level: 0, is_active: true, created_at: '', updated_at: '',
  ...over,
})

const DOUGH = baseItem({ id: 'p1', name: 'Pizza Dough', is_prep: true })
const FLOUR = baseItem({ id: 'i1', name: 'Flour', is_prep: false })

function renderManager(ingredients: InventoryItem[]) {
  render(
    <InventoryManager access={FULL_INVENTORY_ACCESS}
      tenantId="t1"
      tenantSlug="demo"
      initialIngredients={ingredients}
      initialUnits={[GRAM]}
    />,
  )
}

describe('InventoryManager prep recipes', () => {
  it('lets a merchant open the recipe for a prep item, keyed to that item', () => {
    // Arrange
    renderManager([DOUGH])

    // Act
    fireEvent.click(screen.getByRole('button', { name: /more actions for pizza dough/i }))
    fireEvent.click(screen.getByRole('menuitem', { name: /recipe/i }))

    // Assert
    const editor = screen.getByTestId('recipe-editor')
    expect(JSON.parse(editor.getAttribute('data-target') ?? '{}')).toEqual({
      type: 'prep_item',
      prepItemId: 'p1',
    })
  })

  it('offers no recipe for a raw material, which is bought rather than made', () => {
    renderManager([FLOUR])
    fireEvent.click(screen.getByRole('button', { name: /more actions for flour/i }))

    expect(screen.queryByRole('menuitem', { name: /recipe/i })).not.toBeInTheDocument()
  })

  it('keeps the recipe closed until asked, so the list stays scannable', () => {
    renderManager([DOUGH])

    expect(screen.queryByTestId('recipe-editor')).not.toBeInTheDocument()
  })
})

const mockBatch = jest.fn()
jest.mock('@/app/actions/inventory', () => ({
  prepBatchAction: (...args: unknown[]) => mockBatch(...args),
  getStockMovementsAction: async () => ({ success: true, data: [] }),
}))

it('previews the exact ingredients before posting a batch and updates both rows', async () => {
  const plan = { inputs: [{ id: 'i1', name: 'Flour', quantity: 120, unit: 'g' }], quantity: 800, unit: 'g', unitId: 'u-gram' }
  mockBatch.mockResolvedValueOnce({ plan }).mockResolvedValueOnce({ balances: { p1: 800, i1: 880 } })
  renderManager([DOUGH, { ...FLOUR, current_qty: 1000 }])
  fireEvent.click(screen.getByRole('button', { name: /record stock for pizza dough/i }))
  fireEvent.click(screen.getByRole('button', { name: 'Make a batch' }))
  fireEvent.change(screen.getByLabelText(/quantity made/i), { target: { value: '800' } })
  fireEvent.click(screen.getByRole('button', { name: 'Review batch' }))
  expect(await screen.findByText(/120 g.*Flour/)).toBeInTheDocument()
  expect(mockBatch).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Record batch' }))
  expect(await screen.findByText(/880/)).toBeInTheDocument()
  expect(screen.getByText(/800/)).toBeInTheDocument()
  expect(mockBatch.mock.calls[1][2]).toMatchObject({ expected: plan, requestId: expect.any(String) })
})
