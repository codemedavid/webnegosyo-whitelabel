/**
 * Seed: a store with three menu sections in order, the top one at position 0.
 *
 * Reproduces "editing the top category moves it to the bottom": the edit
 * dialog saved `order: editingCategory.order || categories.length`, and 0 is
 * falsy, so the first section was re-saved at position 3.
 *
 * Plain rows with fixed ids, no database: a test renders them directly.
 */
import type { Category } from '@/types/database'

export const TOP_CATEGORY_ORDER_TENANT = 'seed-tenant-top-category'

function section(id: string, name: string, order: number): Category {
  return {
    id,
    tenant_id: TOP_CATEGORY_ORDER_TENANT,
    name,
    description: '',
    icon: '',
    icon_color: undefined,
    order,
    is_active: true,
    display_layout: 'grid',
    default_addons: [],
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  } as Category
}

export function seedTopCategoryOrder(): Category[] {
  return [
    section('seed-cat-rice-meals', 'Rice Meals', 0),
    section('seed-cat-noodles', 'Noodles', 1),
    section('seed-cat-drinks', 'Drinks', 2),
  ]
}
