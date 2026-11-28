import { supabase } from "./supabase";
import { assertRowsChangedOrGone, writeFailure } from "./assert-rows-changed";
import { readAllPages, type PageResponse } from "./gov-reports/paging";
import { listManagedCategories, type ManagedCategory } from "./categories";
import { nextProductOrder, readMovedProductOrder } from "./product-arrangement";
import {
  buildOutletMenuIndex,
  resolveMenuForOutlet,
  type OutletMenuOverrideRow,
} from "./outlet-menu-overrides";
import {
  normalizeModifierGroups,
  splitGroupsToLegacyColumns,
  type ModifierGroup,
  type ModifierSource,
} from "./modifier-groups";

export interface Product {
  id: string;
  tenant_id: string;
  category_id: string;
  name: string;
  description: string;
  price: number;
  discounted_price: number | null;
  image_url: string;
  is_available: boolean;
  presell_enabled?: boolean;
  is_featured: boolean;
  order: number;
  /** Set when auto-86 hid this item; NULL means the merchant chose to. */
  auto_disabled_at?: string | null;
  /**
   * Until when auto-86 leaves this dish on sale although its recipe can't be
   * made — set by the web route when the owner taps "Sell anyway until …".
   * NULL/absent = auto-86 behaves normally.
   */
  auto_86_snoozed_until?: string | null;
  /**
   * Whether Senior/PWD discounts cover this item (default true). The register
   * also honours its category's switch — see `excludedMenuItemIds`.
   */
  gov_discount_eligible?: boolean | null;
  /** The joined category, when the read embeds it (`category:categories(*)`). */
  category?: { gov_discount_eligible?: boolean | null } | null;
  created_at?: string;
  updated_at?: string;
}

/**
 * A category, as every screen in this app sees one.
 *
 * The same row the category management screens edit — there is one read of the
 * `categories` table in this app, in `lib/categories.ts`, so a screen that only
 * needs the name and a screen that draws the icon can never disagree about what
 * a category is.
 */
export type Category = ManagedCategory;

export interface ProductInput {
  name: string;
  description: string;
  price: number;
  discounted_price: number | null;
  image_url: string;
  category_id: string;
  is_available: boolean;
  is_featured: boolean;
  // Unified variations + add-ons. Optional so callers that never touch options
  // (e.g. the availability toggle) stay untouched and backward compatible.
  modifier_groups?: ModifierGroup[];
  /**
   * "Senior/PWD discount applies". Present only when the form loaded it from
   * the row (or the merchant touched the switch), so a save that never showed
   * the switch can never reset an exclusion the owner set on the web.
   */
  gov_discount_eligible?: boolean;
}

/** Pristine form values for adding a new product. */
export const EMPTY_PRODUCT_INPUT: ProductInput = {
  name: "",
  description: "",
  price: 0,
  discounted_price: null,
  image_url: "",
  category_id: "",
  is_available: true,
  is_featured: false,
};

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

/** All editor state derived from a loaded product (or a fresh add). */
export interface EditorFormState {
  form: ProductInput;
  priceText: string;
  discountedPriceText: string;
  modifierGroups: ModifierGroup[];
}

/**
 * Resolve the product editor's initial state from a loaded row, or a clean slate
 * when `loaded` is null.
 *
 * The editor screen is a persistent tab screen that never unmounts, so it is
 * reused when the user goes from editing a product to adding a new one. Passing
 * `null` here (the add path) returns a fresh {@link EMPTY_PRODUCT_INPUT} copy so
 * the previous product's data can never leak into the "New Product" form.
 */
export function buildEditorFormState(
  loaded: (Partial<Product> & ModifierSource) | null
): EditorFormState {
  if (!loaded) {
    return {
      form: { ...EMPTY_PRODUCT_INPUT },
      priceText: "",
      discountedPriceText: "",
      modifierGroups: [],
    };
  }

  const form: ProductInput = {
    name: loaded.name ?? "",
    description: loaded.description ?? "",
    price: loaded.price ?? 0,
    discounted_price: loaded.discounted_price ?? null,
    image_url: loaded.image_url ?? "",
    category_id: loaded.category_id ?? "",
    is_available: loaded.is_available ?? true,
    is_featured: loaded.is_featured ?? false,
    ...(typeof loaded.gov_discount_eligible === "boolean"
      ? { gov_discount_eligible: loaded.gov_discount_eligible }
      : {}),
  };

  return {
    form,
    priceText: String(form.price),
    discountedPriceText: form.discounted_price ? String(form.discounted_price) : "",
    modifierGroups: normalizeModifierGroups(loaded),
  };
}

const POSTGREST_SPECIAL_CHARS = /[%_\\*,.()!=><]/g;
const NON_WORD_CHARS = /[^\w\s-]/g;
const MAX_SEARCH_QUERY_LENGTH = 100;

export function validateProductInput(input: ProductInput): ValidationResult {
  const errors: Record<string, string> = {};

  if (!input.name || input.name.trim().length < 2) {
    errors.name = "Name must be at least 2 characters";
  }

  if (!input.description || input.description.trim().length < 10) {
    errors.description = "Description must be at least 10 characters";
  }

  if (!Number.isFinite(input.price) || input.price <= 0) {
    errors.price = "Price must be positive";
  }

  if (!input.category_id) {
    errors.category_id = "Must select a category";
  }

  if (input.discounted_price !== null && input.discounted_price !== undefined) {
    if (!Number.isFinite(input.discounted_price)) {
      errors.discounted_price = "Discounted price must be a number";
    } else if (input.discounted_price >= input.price) {
      errors.discounted_price = "Discounted price must be lower than the price";
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

/** Escapes PostgREST filter-special characters before an `ilike` search. */
export function sanitizeSearchQuery(query: string): string {
  return query
    .replace(POSTGREST_SPECIAL_CHARS, "")
    .replace(NON_WORD_CHARS, "")
    .trim()
    .slice(0, MAX_SEARCH_QUERY_LENGTH);
}

export interface Margin {
  profit: number;
  marginPercent: number | null;
}

export function calculateMargin(
  price: number,
  costPrice: number | null
): Margin | null {
  if (costPrice === null || costPrice === undefined) return null;

  const profit = price - costPrice;
  const marginPercent = price === 0 ? null : (profit / price) * 100;

  return { profit, marginPercent };
}

function assertValid(input: ProductInput): void {
  const { valid, errors } = validateProductInput(input);
  if (!valid) {
    throw new Error(Object.values(errors).join("; "));
  }
}

/**
 * Expand a product payload into the row actually written to `menu_items`.
 *
 * When the caller edited the options, `modifier_groups` is canonical and the
 * legacy `variation_types` / `variations` / `addons` columns are derived from it
 * — the customer storefront, white-labeled customer app and desktop POS still
 * read those columns, so an add-on saved without them would be invisible to
 * customers. An empty group list clears the legacy columns rather than leaving
 * stale data behind.
 *
 * Callers that never touch the options (the availability toggle) omit
 * `modifier_groups` entirely; their row is passed through untouched so a partial
 * update can never wipe a product's options.
 */
function toMenuItemRow(input: ProductInput): Record<string, unknown> {
  // An absent switch is "not part of this form", never "false": dropping the
  // key (rather than sending undefined) keeps the column out of the write.
  const { gov_discount_eligible: govEligible, ...rest } = input;
  const base = typeof govEligible === "boolean" ? { ...rest, gov_discount_eligible: govEligible } : rest;
  if (!input.modifier_groups) return { ...base };

  return { ...base, ...splitGroupsToLegacyColumns(input.modifier_groups) };
}

/**
 * One response from the platform database carries at most 1,000 rows and says
 * nothing about the rest. The register's menu is read a page at a time up to
 * this many rows; a longer menu fails loudly instead of arriving short.
 */
const MENU_PAGE_SIZE = 1000;
const MAX_MENU_ROWS = 10_000;

/** Every row of a menu read, or an error: never the first part as if it were all. */
async function readWholeMenu<Row>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResponse<Row>>,
): Promise<Row[]> {
  const { rows, isTruncated } = await readAllPages(fetchPage, {
    pageSize: MENU_PAGE_SIZE,
    maxRows: MAX_MENU_ROWS,
  });
  if (isTruncated) {
    throw new Error("This store has more than 10,000 dishes, too many to load on the register.");
  }
  return rows;
}

/**
 * The store's products, priced for one branch when the register belongs to one.
 *
 * Without `outletId` this is the store-wide menu, which is what a
 * single-location merchant has always seen. With it, the list is exactly what
 * that branch sells: dishes it does not carry are gone, its prices are its own,
 * and anything it has run out of comes back marked unavailable rather than
 * missing. The register keeps such a dish as a greyed "Sold out" tile that
 * cannot be added (`buildRegisterItems` in `query/use-pos-catalog.ts`), so the
 * cashier can tell the customer instead of wondering where it went.
 */
export async function listProducts(
  tenantId: string,
  outletId?: string | null,
): Promise<Product[]> {
  // Neither read depends on the other. Start both together so a branch
  // register waits for the slower read, rather than two network round trips.
  //
  // Both are paged. Unpaged, a dish past the first 1,000 never reached the
  // register, and a branch price past the first 1,000 overrides fell back to
  // the store-wide price. A failed page throws: an empty override set is the
  // claim "this branch sells at the store-wide price", which after a failed
  // query rings up the wrong money.
  const [products, overrideRows] = await Promise.all([
    readWholeMenu<Product>((from, to) =>
      supabase
        .from("menu_items")
        .select("*, category:categories(*)")
        .eq("tenant_id", tenantId)
        .order("order", { ascending: true })
        // Ties are common on live stores; `id` breaks them the way the
        // storefront does, so the register lists dishes in the web's order.
        // It also makes the order unique, so pages never overlap or skip.
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<PageResponse<Product>>,
    ),
    outletId
      ? readWholeMenu<OutletMenuOverrideRow>((from, to) =>
          supabase
            .from("outlet_menu_items")
            .select("*")
            .eq("tenant_id", tenantId)
            .eq("outlet_id", outletId)
            // One row per dish per branch, so this order is unique.
            .order("menu_item_id", { ascending: true })
            .range(from, to) as unknown as PromiseLike<PageResponse<OutletMenuOverrideRow>>,
        )
      : Promise.resolve<OutletMenuOverrideRow[]>([]),
  ]);

  if (!outletId) return products;

  return resolveMenuForOutlet(products, buildOutletMenuIndex(overrideRows), outletId) as Product[];
}

export async function createProduct(
  tenantId: string,
  input: ProductInput
): Promise<Product> {
  assertValid(input);

  // A new product joins the END of its category; the DB default (0) would tie
  // it with whatever the merchant arranged first.
  const order = await nextProductOrder(tenantId, input.category_id);

  const { data, error } = await supabase
    .from("menu_items")
    .insert({ tenant_id: tenantId, ...toMenuItemRow(input), order })
    .select()
    .single();

  if (error) throw error;
  return data as unknown as Product;
}

/** The form fields `pickChangedProductFields` compares, in a fixed order. */
const EDITABLE_PRODUCT_FIELDS = [
  "name",
  "description",
  "price",
  "discounted_price",
  "image_url",
  "category_id",
  "is_available",
  "is_featured",
  "gov_discount_eligible",
] as const;

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * Only what the merchant changed since the form loaded (menu-03).
 *
 * The editor saves its whole form, but the dish can change underneath it:
 * the Products list or the register marks it sold out, the web edits the
 * price, another phone renames it. Writing every column would undo those.
 * A field equal to what the form loaded with is left out of the write, so a
 * change made elsewhere survives a save that never touched it.
 */
export function pickChangedProductFields(
  baseline: ProductInput,
  candidate: ProductInput
): Partial<ProductInput> {
  const changed: Partial<ProductInput> = {};
  const target = changed as Record<string, unknown>;
  for (const key of EDITABLE_PRODUCT_FIELDS) {
    if (!(key in candidate)) continue;
    if (!sameValue(baseline[key], candidate[key])) target[key] = candidate[key];
  }
  if (candidate.modifier_groups && !sameValue(baseline.modifier_groups ?? [], candidate.modifier_groups)) {
    changed.modifier_groups = candidate.modifier_groups;
  }
  return changed;
}

export interface UpdateProductOptions {
  /**
   * What the form loaded with. When given, only the fields that differ from it
   * are written (see `pickChangedProductFields`); nothing changed = no write.
   */
  baseline?: ProductInput;
}

export async function updateProduct(
  productId: string,
  tenantId: string,
  input: ProductInput,
  options: UpdateProductOptions = {}
): Promise<Product | null> {
  assertValid(input);

  const fields = options.baseline ? pickChangedProductFields(options.baseline, input) : input;
  if (Object.keys(fields).length === 0) return null;

  const order =
    "category_id" in fields
      ? await readMovedProductOrder(tenantId, productId, input.category_id)
      : undefined;
  const row = toMenuItemRow(fields as ProductInput);

  const { data, error } = await supabase
    .from("menu_items")
    .update(order === undefined ? row : { ...row, order })
    .eq("id", productId)
    .eq("tenant_id", tenantId)
    .select()
    .single();

  if (error) throw error;
  return data as unknown as Product;
}

export async function deleteProduct(
  productId: string,
  tenantId: string
): Promise<void> {
  // Zero rows deleted with the dish still there = row-level security refused
  // the delete; zero rows with it already gone is a repeated tap.
  const result = await assertRowsChangedOrGone(
    await supabase.from("menu_items").delete().eq("id", productId).eq("tenant_id", tenantId).select("id"),
    () => supabase.from("menu_items").select("id").eq("id", productId).eq("tenant_id", tenantId).limit(1),
  );
  if (!result.ok) throw writeFailure(result);
}

// The on/off switch is NOT a row write from here: it goes through the web
// route (`lib/dish-availability.ts`), which checks whether a dish can be made
// before putting it back on sale and owns the auto-86 marker and snooze.

/**
 * The store's categories in menu order.
 *
 * Kept as a name here because the register, the analytics screen and the
 * product editor have always imported it from this module; the read itself
 * lives with the rest of the category service.
 */
export const listCategories = listManagedCategories;
