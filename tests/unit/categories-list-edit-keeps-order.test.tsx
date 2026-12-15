/**
 * Editing a menu section must keep its place. The top section sits at
 * position 0, and the dialog used to save `order || categories.length`, so a
 * description change on the first section dropped it to the bottom of the menu.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { seedTopCategoryOrder } from '../seeders/bugs/top-category-order'

const updateCategoryAction = jest.fn()

jest.mock('@/app/actions/categories', () => ({
  createCategoryAction: jest.fn(),
  updateCategoryAction: (...args: unknown[]) => updateCategoryAction(...args),
  deleteCategoryAction: jest.fn(),
  reorderCategoriesAction: jest.fn(),
}))

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

async function renderSeededList() {
  const categories = seedTopCategoryOrder()
  // next/jest leaves static imports ahead of jest.mock; import lazily.
  const { CategoriesList } = await import('@/components/admin/categories-list')
  render(<CategoriesList categories={categories} tenantSlug="seed-store" tenantId={categories[0].tenant_id} />)
  return categories
}

/** The row's edit button: the first icon button beside the section's name. */
function editButtonFor(name: string): HTMLElement {
  let node: HTMLElement | null = screen.getByText(name)
  while (node && node.querySelectorAll('button').length < 2) node = node.parentElement
  if (!node) throw new Error(`no row for ${name}`)
  return node.querySelectorAll('button')[node.querySelectorAll('button').length - 2] as HTMLElement
}

async function editDescription(name: string, description: string) {
  fireEvent.click(editButtonFor(name))
  const dialog = await screen.findByRole('dialog')
  const field = within(dialog).getByLabelText(/description/i)
  fireEvent.change(field, { target: { value: description } })
  fireEvent.click(within(dialog).getByRole('button', { name: /^update$/i }))
}

describe('editing a menu section keeps its position', () => {
  beforeEach(() => jest.clearAllMocks())

  it('keeps the top section at position 0', async () => {
    const [top] = await renderSeededList()
    updateCategoryAction.mockResolvedValue({ success: true, data: { ...top, description: 'Served with garlic rice' } })

    await editDescription('Rice Meals', 'Served with garlic rice')

    await waitFor(() => expect(updateCategoryAction).toHaveBeenCalledTimes(1))
    const [categoryId, , , input] = updateCategoryAction.mock.calls[0]
    expect(categoryId).toBe(top.id)
    expect(input.order).toBe(0)
  })

  it('keeps a middle section where it was', async () => {
    const [, middle] = await renderSeededList()
    updateCategoryAction.mockResolvedValue({ success: true, data: { ...middle, description: 'Hot soups too' } })

    await editDescription('Noodles', 'Hot soups too')

    await waitFor(() => expect(updateCategoryAction).toHaveBeenCalledTimes(1))
    expect(updateCategoryAction.mock.calls[0][3].order).toBe(1)
  })
})
