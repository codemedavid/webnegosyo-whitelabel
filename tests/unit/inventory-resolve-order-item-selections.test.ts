/**
 * @jest-environment node
 */
import { describe, test, expect } from '@jest/globals'
import {
  orderItemHasSelectionMetadata,
  resolveOrderItemSelections,
  type MenuItemOptionCatalogRow,
  type SavedOrderItemRow,
} from '@/lib/inventory/resolve-order-item-selections'

const LATTE_CATALOG: MenuItemOptionCatalogRow = {
  id: 'latte-1',
  modifier_groups: [
    {
      id: 'grp-temp',
      name: 'Choice of',
      display_order: 0,
      min_select: 1,
      max_select: 1,
      options: [
        { id: 'opt-hot', name: 'Hot', price_modifier: 0, display_order: 0 },
        { id: 'opt-iced', name: 'Iced', price_modifier: 15, display_order: 1 },
      ],
    },
    {
      id: 'grp-milk',
      name: 'Choice of Milk',
      display_order: 1,
      min_select: 1,
      max_select: 1,
      options: [
        { id: 'opt-reg', name: 'Regular Milk', price_modifier: 0, display_order: 0 },
        { id: 'opt-oat', name: 'OatMilk', price_modifier: 45, display_order: 1 },
      ],
    },
    {
      id: 'grp-addons',
      name: 'Add-ons',
      selection_mode: 'quantity',
      display_order: 2,
      min_select: 0,
      max_select: null,
      options: [
        { id: 'opt-shot', name: 'Extra Shot', price_modifier: 30, display_order: 0 },
        { id: 'opt-pearl', name: 'Pearl', price_modifier: 20, display_order: 1 },
      ],
    },
  ],
  variation_types: [
    {
      id: 'vt-size',
      name: 'Size',
      is_required: false,
      display_order: 0,
      options: [
        { id: 'var-small', name: 'Small', price_modifier: 0, display_order: 0 },
        { id: 'var-large', name: 'Large', price_modifier: 20, display_order: 1 },
      ],
    },
  ],
  variations: [{ id: 'legacy-var-tall', name: 'Tall', price_modifier: 10 }],
  addons: [{ id: 'legacy-addon-whip', name: 'Whipped Cream', price: 25 }],
}

describe('orderItemHasSelectionMetadata', () => {
  test('detects variation_selections, variation, addon_details, and addons', () => {
    expect(orderItemHasSelectionMetadata({ menu_item_id: 'latte-1', quantity: 1 })).toBe(false)
    expect(
      orderItemHasSelectionMetadata({
        menu_item_id: 'latte-1',
        quantity: 1,
        variation: '  ',
        addons: [],
        variation_selections: [],
        addon_details: [],
      }),
    ).toBe(false)
    expect(
      orderItemHasSelectionMetadata({
        menu_item_id: 'latte-1',
        quantity: 1,
        variation_selections: [{ typeName: 'Choice of', optionName: 'Iced' }],
      }),
    ).toBe(true)
    expect(
      orderItemHasSelectionMetadata({
        menu_item_id: 'latte-1',
        quantity: 1,
        variation: 'Iced',
      }),
    ).toBe(true)
    expect(
      orderItemHasSelectionMetadata({
        menu_item_id: 'latte-1',
        quantity: 1,
        addon_details: [{ name: 'Extra Shot', quantity: 2 }],
      }),
    ).toBe(true)
    expect(
      orderItemHasSelectionMetadata({
        menu_item_id: 'latte-1',
        quantity: 1,
        addons: ['Whipped Cream'],
      }),
    ).toBe(true)
  })
})

describe('resolveOrderItemSelections', () => {
  test('resolves variation_selections against modifier_groups (case-insensitive trimmed) and falls back to variation_types', () => {
    const rows: SavedOrderItemRow[] = [
      {
        menu_item_id: 'latte-1',
        quantity: 2,
        variation_selections: [
          { typeName: ' choice of ', optionName: ' iced ' },
          { typeName: 'Choice of Milk', optionName: 'Regular Milk' },
          { typeName: 'Size', optionName: 'Large' },
        ],
      },
    ]

    const resolved = resolveOrderItemSelections(rows, new Map([['latte-1', LATTE_CATALOG]]))
    expect(resolved).toEqual([
      {
        menuItemId: 'latte-1',
        quantity: 2,
        optionIds: ['opt-iced', 'opt-reg', 'var-large'],
        addonIds: [],
        modifierOptionIds: ['opt-iced', 'opt-reg', 'var-large'],
      },
    ])
  })

  test('resolves legacy variation string across modifier_groups, variation_types, and variations', () => {
    const rows: SavedOrderItemRow[] = [
      {
        menu_item_id: 'latte-1',
        quantity: 1,
        variation: 'Large, Iced, Tall',
      },
    ]

    const resolved = resolveOrderItemSelections(rows, new Map([['latte-1', LATTE_CATALOG]]))
    expect(resolved).toEqual([
      {
        menuItemId: 'latte-1',
        quantity: 1,
        optionIds: ['var-large', 'opt-iced', 'legacy-var-tall'],
        addonIds: [],
        modifierOptionIds: ['var-large', 'opt-iced', 'legacy-var-tall'],
      },
    ])
  })

  test('resolves addon_details with portions > 1 and omits addonQuantities when quantity is 1', () => {
    const rows: SavedOrderItemRow[] = [
      {
        menu_item_id: 'latte-1',
        quantity: 1,
        addon_details: [
          { name: 'Extra Shot', quantity: 2 },
          { name: 'Whipped Cream', quantity: 1 },
        ],
      },
    ]

    const resolved = resolveOrderItemSelections(rows, new Map([['latte-1', LATTE_CATALOG]]))
    expect(resolved).toEqual([
      {
        menuItemId: 'latte-1',
        quantity: 1,
        optionIds: [],
        addonIds: ['opt-shot', 'legacy-addon-whip'],
        modifierOptionIds: ['opt-shot', 'legacy-addon-whip'],
        addonQuantities: { 'opt-shot': 2 },
      },
    ])
  })

  test('resolves legacy addons string array including ×N / xN portion suffixes', () => {
    const rows: SavedOrderItemRow[] = [
      {
        menu_item_id: 'latte-1',
        quantity: 1,
        addons: ['Extra Shot', 'Pearl ×2', 'Whipped Cream x3'],
      },
    ]

    const resolved = resolveOrderItemSelections(rows, new Map([['latte-1', LATTE_CATALOG]]))
    expect(resolved).toEqual([
      {
        menuItemId: 'latte-1',
        quantity: 1,
        optionIds: [],
        addonIds: ['opt-shot', 'opt-pearl', 'legacy-addon-whip'],
        modifierOptionIds: ['opt-shot', 'opt-pearl', 'legacy-addon-whip'],
        addonQuantities: {
          'opt-pearl': 2,
          'legacy-addon-whip': 3,
        },
      },
    ])
  })

  test('skips ambiguous duplicate option names within the same dish rather than guessing', () => {
    const ambiguousCatalog: MenuItemOptionCatalogRow = {
      id: 'tea-1',
      modifier_groups: [
        {
          id: 'g1',
          name: 'Ice Level',
          display_order: 0,
          min_select: 1,
          max_select: 1,
          options: [{ id: 'ice-regular', name: 'Regular', price_modifier: 0, display_order: 0 }],
        },
        {
          id: 'g2',
          name: 'Sugar Level',
          display_order: 1,
          min_select: 1,
          max_select: 1,
          options: [{ id: 'sugar-regular', name: 'Regular', price_modifier: 0, display_order: 0 }],
        },
      ],
    }

    // Legacy string without typeName is ambiguous for "Regular"
    const legacyResolved = resolveOrderItemSelections(
      [{ menu_item_id: 'tea-1', quantity: 1, variation: 'Regular' }],
      new Map([['tea-1', ambiguousCatalog]]),
    )
    expect(legacyResolved).toEqual([{ menuItemId: 'tea-1', quantity: 1 }])

    // Structured variation_selections disambiguates by typeName
    const structuredResolved = resolveOrderItemSelections(
      [{ menu_item_id: 'tea-1', quantity: 1, variation_selections: [{ typeName: 'Sugar Level', optionName: 'Regular' }] }],
      new Map([['tea-1', ambiguousCatalog]]),
    )
    expect(structuredResolved).toEqual([
      {
        menuItemId: 'tea-1',
        quantity: 1,
        optionIds: ['sugar-regular'],
        addonIds: [],
        modifierOptionIds: ['sugar-regular'],
      },
    ])
  })

  test('keeps lines unmerged, filters invalid lines, and returns base-only items when no options match', () => {
    const rows: SavedOrderItemRow[] = [
      { menu_item_id: null, quantity: 1, variation: 'Iced' },
      { menu_item_id: '', quantity: 1 },
      { menu_item_id: 'latte-1', quantity: 0 },
      { menu_item_id: 'latte-1', quantity: 1, variation: 'Unknown Option' },
      { menu_item_id: 'latte-1', quantity: 2 },
    ]

    const resolved = resolveOrderItemSelections(rows, new Map([['latte-1', LATTE_CATALOG]]))
    expect(resolved).toEqual([
      { menuItemId: 'latte-1', quantity: 1 },
      { menuItemId: 'latte-1', quantity: 2 },
    ])
  })
})
