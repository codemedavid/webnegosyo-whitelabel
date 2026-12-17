/**
 * The Products tab's "All" view, grouped by category in menu order.
 *
 * A flat list of 80 dishes made "where is the Sinigang" a scroll; under its
 * section heading it is where the merchant already looks on the menu. Dishes
 * whose category is gone (deleted, or a stale id) gather under one
 * "No category" group at the end — hidden from customers until moved, so the
 * group says so rather than letting them vanish from this list too.
 */

export interface GroupableProduct {
  category_id: string | null | undefined;
}

export interface GroupableCategory {
  id: string;
  name: string;
  is_active?: boolean;
}

export interface ProductGroup<P> {
  /** The category id, or null for "No category". */
  categoryId: string | null;
  title: string;
  /** The section is switched off: none of these show on the menu. */
  isHidden: boolean;
  products: P[];
}

export function groupProductsByCategory<P extends GroupableProduct>(
  products: readonly P[],
  categories: readonly GroupableCategory[],
): ProductGroup<P>[] {
  const known = new Set(categories.map((category) => category.id));
  const groups: ProductGroup<P>[] = [];

  for (const category of categories) {
    const inIt = products.filter((product) => product.category_id === category.id);
    if (inIt.length === 0) continue;
    groups.push({
      categoryId: category.id,
      title: category.name,
      isHidden: category.is_active === false,
      products: inIt,
    });
  }

  const orphans = products.filter((product) => !product.category_id || !known.has(product.category_id));
  if (orphans.length > 0) {
    groups.push({ categoryId: null, title: "No category", isHidden: true, products: orphans });
  }

  return groups;
}
