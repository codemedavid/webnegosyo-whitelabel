/**
 * The recipe workbench: pick a dish on the left, build its recipe on the right.
 *
 * What this replaces: a tab that could only *link out* to the menu-item form.
 * Every recipe meant a page navigation, a scroll past the cost fields, and a
 * trip back — with no search, so on a 51-dish menu you could not even find the
 * dish you meant. That is the reported bug: "we can't create a recipe for an
 * item and we can't see any item we want to add a recipe with."
 *
 * The editor is `DishRecipePanel` (tested on its own); this covers the picker
 * around it and the wiring between the two.
 */

import { render, screen, fireEvent, within } from '@testing-library/react'
import { RecipeWorkbench } from '@/components/admin/recipe-workbench'
import type { RecipeCoverageRow } from '@/lib/inventory/recipe-coverage'
import type { InventoryItem, RecipeComponent } from '@/types/database'

const mockRefresh = jest.fn()
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))

// The editor does its own server round-trips; this suite is about the picker.
jest.mock('@/components/admin/dish-recipe/dish-recipe-panel', () => ({
  DishRecipePanel: ({
    menuItemId,
    copySources,
    onSavingChange,
    onSaved,
  }: {
    menuItemId: string
    copySources?: { menuItemId: string }[]
    onSavingChange?: (saving: boolean) => void
    onSaved?: () => void
  }) => (
    <div data-testid="recipe-editor" data-copy-sources={(copySources ?? []).map((source) => source.menuItemId).join(',')}>
      editing {menuItemId}
      <button type="button" onClick={() => onSavingChange?.(true)}>Begin recipe save</button>
      <button type="button" onClick={() => onSavingChange?.(false)}>Finish recipe save</button>
      <button type="button" onClick={() => onSaved?.()}>Recipe saved</button>
    </div>
  ),
}))

const ROWS: RecipeCoverageRow[] = [
  { menuItemId: 'm2', name: 'Bicol Express', hasRecipe: false, ingredientCount: 0 },
  { menuItemId: 'm3', name: 'Chicken Adobo Rice', hasRecipe: false, ingredientCount: 0 },
  { menuItemId: 'm1', name: 'Adobo', hasRecipe: true, ingredientCount: 3 },
]

function ingredient(id: string, name: string): InventoryItem {
  return { id, name, tenant_id: 't1', is_active: true } as InventoryItem
}

function renderWorkbench({
  rows = ROWS,
  ingredients = [ingredient('pork', 'Pork Belly')],
  components = [{ recipe_id: 'r1', inventory_item_id: 'pork' } as RecipeComponent],
} = {}) {
  render(
    <RecipeWorkbench
      tenantId="t1"
      tenantSlug="cafe"
      rows={rows}
      ingredients={ingredients}
      components={components}
    />,
  )
}

/**
 * The selected dish's name appears in both panes by design — once in the list,
 * once as the editor heading. Picker assertions are scoped so they test the
 * list rather than accidentally matching the heading.
 */
function picker() {
  return within(screen.getByTestId('workbench-picker'))
}

describe('picking a dish', () => {
  it('lists every dish so you can see what you are choosing from', () => {
    renderWorkbench()

    expect(picker().getByText('Bicol Express')).toBeInTheDocument()
    expect(picker().getByText('Adobo')).toBeInTheDocument()
  })

  it('finds a dish by a word anywhere in its name', () => {
    renderWorkbench()

    fireEvent.change(screen.getByPlaceholderText(/search dishes/i), {
      target: { value: 'adobo' },
    })

    expect(picker().getByText('Chicken Adobo Rice')).toBeInTheDocument()
    expect(picker().queryByText('Bicol Express')).not.toBeInTheDocument()
  })

  it('narrows to only the dishes still needing a recipe', () => {
    renderWorkbench()

    fireEvent.click(screen.getByRole('button', { name: /needs recipe/i }))

    expect(picker().queryByText('Adobo')).not.toBeInTheDocument()
    expect(picker().getByText('Bicol Express')).toBeInTheDocument()
  })

  it('shows how many dishes sit behind each filter', () => {
    renderWorkbench()

    expect(screen.getByRole('button', { name: /needs recipe 2/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /set up 1/i })).toBeInTheDocument()
  })

  it('says so when a search matches nothing, rather than showing a blank column', () => {
    renderWorkbench()

    fireEvent.change(screen.getByPlaceholderText(/search dishes/i), {
      target: { value: 'pizza' },
    })

    expect(screen.getByText(/no dishes match/i)).toBeInTheDocument()
  })
})

describe('building the recipe', () => {
  it('opens the first dish needing a recipe, so the work starts without a click', () => {
    // The list is already ordered actionable-first, so landing on nothing
    // selected would waste the one decision the screen has made for you.
    renderWorkbench()

    expect(screen.getByTestId('recipe-editor')).toHaveTextContent('editing m2')
  })

  it('switches the editor to whichever dish you pick, without navigating away', () => {
    renderWorkbench()

    fireEvent.click(screen.getByText('Adobo'))

    expect(screen.getByTestId('recipe-editor')).toHaveTextContent('editing m1')
  })

  it('offers the dishes that already have a recipe as copy sources', () => {
    renderWorkbench()

    expect(screen.getByTestId('recipe-editor')).toHaveAttribute('data-copy-sources', 'm1')
  })

  it('names the dish being edited, so the two panes cannot be confused', () => {
    renderWorkbench()

    fireEvent.click(screen.getByText('Adobo'))

    expect(within(screen.getByTestId('workbench-editor-pane')).getByText('Adobo')).toBeInTheDocument()
  })

  it('marks the selected dish in the list', () => {
    renderWorkbench()

    fireEvent.click(screen.getByText('Adobo'))

    expect(screen.getByTestId('dish-m1')).toHaveAttribute('aria-current', 'true')
  })

  it('does not replace the editor while its recipe write is pending', () => {
    renderWorkbench()

    fireEvent.click(screen.getByRole('button', { name: /begin recipe save/i }))
    fireEvent.click(picker().getByText('Adobo'))

    expect(screen.getByTestId('recipe-editor')).toHaveTextContent('editing m2')
    expect(screen.getByTestId('dish-m1')).toBeDisabled()
  })
})

describe('when there is nothing to work with', () => {
  it('sends a merchant with no ingredients to the Ingredients tab first', () => {
    renderWorkbench({ ingredients: [], components: [] })

    expect(screen.getByText(/add ingredients first/i)).toBeInTheDocument()
    expect(screen.queryByTestId('recipe-editor')).not.toBeInTheDocument()
  })

  it('still flags ingredients that no recipe consumes', () => {
    renderWorkbench({
      ingredients: [ingredient('pork', 'Pork Belly'), ingredient('mozza', 'Mozzarella')],
    })

    expect(screen.getByText('Mozzarella')).toBeInTheDocument()
  })
})

describe('portion picks that deduct nothing', () => {
  const WINGS: RecipeCoverageRow = {
    menuItemId: 'm9', name: 'Wings', hasRecipe: true, ingredientCount: 1, unrecipedOptionGroups: ['Flavours'],
  }

  it('flags the dish in the list and explains the fix beside its recipe', () => {
    renderWorkbench({ rows: [WINGS] })

    expect(within(screen.getByTestId('dish-m9')).getByText(/Flavours picks deduct nothing/)).toBeInTheDocument()
    expect(screen.getByTestId('unreciped-option-groups-hint')).toHaveTextContent(/Amounts change by/)
  })

  it('says nothing for a dish whose picks are set up', () => {
    renderWorkbench({ rows: [{ ...WINGS, unrecipedOptionGroups: undefined }] })

    expect(screen.queryByTestId('unreciped-option-groups-hint')).not.toBeInTheDocument()
  })
})

describe('after a recipe is saved (bug 2026-12-15)', () => {
  // A cafe saved a recipe and the dish kept reading "No recipe yet": the list
  // is server data, and nothing asked for it again after the save.
  it('reloads the list so the dish stops reading "No recipe yet"', () => {
    mockRefresh.mockClear()
    renderWorkbench()

    fireEvent.click(screen.getByRole('button', { name: 'Recipe saved' }))

    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('names the sizes that still deduct nothing on a dish set up by size', () => {
    renderWorkbench({
      rows: [{ menuItemId: 'm7', name: 'Avocado Coffee', hasRecipe: true, ingredientCount: 3, versionsWithoutRecipe: ['12 oz'] }],
    })

    expect(within(screen.getByTestId('dish-m7')).getByText('3 ingredients')).toBeInTheDocument()
    expect(within(screen.getByTestId('dish-m7')).getByText(/12 oz deducts nothing/)).toBeInTheDocument()
  })
})
