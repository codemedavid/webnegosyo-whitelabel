/**
 * Which dishes are actually linked to inventory.
 *
 * A menu item with no recipe deducts nothing when it sells, and the live
 * platform has stores where that is true of every dish. The menu list needs a
 * cheap answer — one query, an id set — so it can mark the dishes whose sales
 * silently move no stock.
 */

import { collectLinkedMenuItemIds, dishesNeedingChoiceCheck } from '@/lib/inventory/recipe-link'

const DISH_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const DISH_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

describe('collectLinkedMenuItemIds', () => {
  it('collects the dishes whose base recipe lists at least one ingredient', () => {
    const linked = collectLinkedMenuItemIds([
      { recipes: { menu_item_id: DISH_A, target_type: 'menu_item' } },
      { recipes: { menu_item_id: DISH_A, target_type: 'menu_item' } },
      { recipes: { menu_item_id: DISH_B, target_type: 'menu_item' } },
    ])

    expect(linked).toEqual([DISH_A, DISH_B])
  })

  it('does not count an addon or prep recipe as linking the dish', () => {
    // The same rule auto-86 and coverage use: only a `menu_item` recipe makes
    // the dish itself depletable.
    const linked = collectLinkedMenuItemIds([
      { recipes: { menu_item_id: DISH_A, target_type: 'addon' } },
      { recipes: { menu_item_id: null, target_type: 'prep_item' } },
    ])

    expect(linked).toEqual([])
  })

  it('survives rows whose recipe join came back empty', () => {
    const linked = collectLinkedMenuItemIds([
      { recipes: null },
      { recipes: { menu_item_id: DISH_B, target_type: 'menu_item' } },
    ])

    expect(linked).toEqual([DISH_B])
  })
})

describe('dishes linked through a required choice', () => {
  const sizes = {
    id: DISH_A,
    modifier_groups: [
      {
        id: 'g-size', name: 'Size', min_select: 1, max_select: 1, display_order: 0,
        options: [{ id: 'o-16', name: '16 oz', price_modifier: 0, display_order: 0 }],
      },
      {
        id: 'g-add', name: 'Add-ons', min_select: 0, max_select: null, display_order: 1,
        options: [{ id: 'o-shot', name: 'Extra shot', price_modifier: 30, display_order: 0 }],
      },
    ],
  } as never

  it('asks for the option JSON only of dishes with a choice recipe and no base', () => {
    const rows = [
      { recipes: { menu_item_id: DISH_A, target_type: 'modifier_option', modifier_option_id: 'o-16' } },
      { recipes: { menu_item_id: DISH_B, target_type: 'menu_item' } },
      { recipes: { menu_item_id: DISH_B, target_type: 'modifier_option', modifier_option_id: 'o-x' } },
    ]

    expect(dishesNeedingChoiceCheck(rows)).toEqual([DISH_A])
  })

  it('links a dish whose every sale picks a size that carries ingredients', () => {
    const rows = [{ recipes: { menu_item_id: DISH_A, target_type: 'modifier_option', modifier_option_id: 'o-16' } }]

    expect(collectLinkedMenuItemIds(rows, [sizes])).toEqual([DISH_A])
  })

  it('does not link a dish through an optional add-on alone', () => {
    const rows = [{ recipes: { menu_item_id: DISH_A, target_type: 'modifier_option', modifier_option_id: 'o-shot' } }]

    expect(collectLinkedMenuItemIds(rows, [sizes])).toEqual([])
  })
})
