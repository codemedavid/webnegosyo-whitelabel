/**
 * "Where it's sold" — which branches carry a dish, decided in the editor.
 *
 * Plan: docs/plans/2026-11-15-app-menu-editing-and-branches.md (B, D).
 *
 * `outlet_menu_items` is override-only / opt-out (see `outlet-menu-overrides.ts`):
 * no row = the branch sells the dish at the store price. The editor therefore
 * holds a DRAFT of what the owner wants per branch and, on Save, turns it into
 * the smallest set of row writes against what the database holds right then
 * (`planProductBranchWrites`, re-read by the service first), so a branch's own
 * sale, opt-out or sold-out mark is never lost and untouched branches are not
 * rewritten.
 *
 * Pure: nothing here queries, throws, or mutates its input.
 */

import {
  findOutletMenuOverride,
  isItemListedAtOutlet,
  resolveItemForOutlet,
  type NamedBranch,
  type OutletMenuIndex,
  type OutletMenuOverrideRow,
  type OverridableMenuItem,
} from "./outlet-menu-overrides";
import {
  INHERITED_BRANCH_VALUES,
  planBranchOverrideWrite,
  type BranchMenuOverrideValues,
} from "./branch-menu";

export type { NamedBranch };

/** "All branches" (the default) or a ticked list. */
export type BranchReach = "all" | "some";

/** One branch in the draft. */
export interface BranchPick {
  /** Ticked. Only read while the reach is "some". */
  listed: boolean;
  /** What the owner typed for this branch's price; blank = the store price. */
  priceText: string;
}

export interface ProductBranchDraft {
  reach: BranchReach;
  picks: Readonly<Record<string, BranchPick>>;
}

/** What the database should end up saying about one branch. */
export interface DesiredBranch {
  outletId: string;
  isListed: boolean;
  /** NULL = the store price; undefined = leave whatever is stored. */
  price: number | null | undefined;
}

/** One row write for one dish at one branch. */
export type BranchRowWrite =
  | { kind: "upsert"; outletId: string; menuItemId: string; values: BranchMenuOverrideValues }
  | { kind: "delete"; outletId: string; menuItemId: string };

const blankPick = (): BranchPick => ({ listed: true, priceText: "" });

function formatPrice(price: number | null): string {
  if (price === null) return "";
  return Number.isInteger(price) ? String(price) : price.toFixed(2);
}

/**
 * The draft as the database has it now. A new dish (no id) and a dish no
 * branch has an opinion about both open on "All branches", blank prices.
 */
export function draftFromOverrides(
  menuItemId: string | null,
  branches: readonly NamedBranch[],
  index: OutletMenuIndex,
): ProductBranchDraft {
  const picks: Record<string, BranchPick> = {};
  let everywhere = true;

  for (const branch of branches) {
    const override = menuItemId ? findOutletMenuOverride(index, branch.id, menuItemId) : null;
    const listed = isItemListedAtOutlet(override);
    if (!listed) everywhere = false;
    picks[branch.id] = { listed, priceText: formatPrice(override?.price ?? null) };
  }

  return { reach: everywhere ? "all" : "some", picks };
}

export function setBranchReach(draft: ProductBranchDraft, reach: BranchReach): ProductBranchDraft {
  if (reach === draft.reach) return draft;
  return { ...draft, reach };
}

/** Tick or untick one branch (switches the draft to "Only some branches"). */
export function toggleBranchPick(draft: ProductBranchDraft, outletId: string): ProductBranchDraft {
  const pick = draft.picks[outletId] ?? blankPick();
  return {
    reach: "some",
    picks: { ...draft.picks, [outletId]: { ...pick, listed: !pick.listed } },
  };
}

/**
 * Tap one branch's box in the checklist. While "All branches" is on, that
 * means "every branch but this one".
 */
export function tapBranch(
  draft: ProductBranchDraft,
  branches: readonly NamedBranch[],
  outletId: string,
): ProductBranchDraft {
  if (draft.reach !== "all") return toggleBranchPick(draft, outletId);
  const picks: Record<string, BranchPick> = {};
  for (const branch of branches) {
    const pick = draft.picks[branch.id] ?? blankPick();
    picks[branch.id] = { ...pick, listed: branch.id !== outletId };
  }
  return { reach: "some", picks };
}

/** The "All branches" box: on when every branch is ticked; tapping it flips them all. */
export function tapAllBranches(
  draft: ProductBranchDraft,
  branches: readonly NamedBranch[],
): ProductBranchDraft {
  if (!isEveryBranchTicked(draft, branches)) return { ...draft, reach: "all" };
  const picks: Record<string, BranchPick> = {};
  for (const branch of branches) {
    picks[branch.id] = { ...(draft.picks[branch.id] ?? blankPick()), listed: false };
  }
  return { reach: "some", picks };
}

export function isEveryBranchTicked(
  draft: ProductBranchDraft,
  branches: readonly NamedBranch[],
): boolean {
  return branches.every((branch) => isListedIn(draft, branch.id));
}

export function setBranchPriceText(
  draft: ProductBranchDraft,
  outletId: string,
  priceText: string,
): ProductBranchDraft {
  const pick = draft.picks[outletId] ?? blankPick();
  return { ...draft, picks: { ...draft.picks, [outletId]: { ...pick, priceText } } };
}

/** Blank = the store price (null); anything else must be a number ≥ 0. */
export function parseBranchPrice(text: string): { ok: true; price: number | null } | { ok: false } {
  const trimmed = text.trim().replace(/,/g, "");
  if (trimmed === "") return { ok: true, price: null };
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return { ok: false };
  return { ok: true, price: Math.round(value * 100) / 100 };
}

function isListedIn(draft: ProductBranchDraft, outletId: string): boolean {
  return draft.reach === "all" || (draft.picks[outletId]?.listed ?? true);
}

/**
 * The problems that stop a save, keyed `branches` (the whole section) or
 * `price:<outletId>`. Empty = fine.
 */
export function validateBranchDraft(
  draft: ProductBranchDraft,
  branches: readonly NamedBranch[],
): Record<string, string> {
  const errors: Record<string, string> = {};

  if (branches.length > 0 && !branches.some((branch) => isListedIn(draft, branch.id))) {
    errors.branches =
      "Tick at least one branch. To stop selling it everywhere, switch “On the menu” off instead.";
  }

  for (const branch of branches) {
    const pick = draft.picks[branch.id];
    if (!pick || !isListedIn(draft, branch.id)) continue;
    if (!parseBranchPrice(pick.priceText).ok) {
      errors[`price:${branch.id}`] = "Enter a price, or leave it blank for the store price";
    }
  }

  return errors;
}

/**
 * What the database should say per branch. An unticked branch keeps its price
 * in the draft (the field is only hidden), so it gets it back if the dish
 * returns; a hidden price that does not parse is left as stored, never cleared.
 */
export function desiredBranches(
  draft: ProductBranchDraft,
  branches: readonly NamedBranch[],
): DesiredBranch[] {
  return branches.map((branch) => {
    const parsed = parseBranchPrice(draft.picks[branch.id]?.priceText ?? "");
    return {
      outletId: branch.id,
      isListed: isListedIn(draft, branch.id),
      price: parsed.ok ? parsed.price : undefined,
    };
  });
}

/** Same outcome in the database — what decides "unsaved changes". */
export function isSameBranchDraft(
  a: ProductBranchDraft,
  b: ProductBranchDraft,
  branches: readonly NamedBranch[],
): boolean {
  const left = desiredBranches(a, branches);
  const right = desiredBranches(b, branches);
  return left.every(
    (row, i) => row.isListed === right[i].isListed && row.price === right[i].price,
  );
}

/** The line under the section title: "All 3 branches", "2 of 3 branches". */
export function describeBranchDraft(
  draft: ProductBranchDraft,
  branches: readonly NamedBranch[],
): string {
  const listed = branches.filter((branch) => isListedIn(draft, branch.id));
  if (listed.length === branches.length) {
    return branches.length === 2 ? "Both branches" : `All ${branches.length} branches`;
  }
  if (listed.length === 1) return `Only ${listed[0].name}`;
  return `${listed.length} of ${branches.length} branches`;
}

/**
 * The row writes that make the database match `desired`, given the dish's
 * CURRENT rows (`rows`, freshly read). A branch's sale, opt-out and sold-out
 * mark ride along unchanged; a row left saying nothing is deleted.
 */
export function planProductBranchWrites(
  menuItemId: string,
  desired: readonly DesiredBranch[],
  rows: readonly OutletMenuOverrideRow[],
): BranchRowWrite[] {
  const byOutlet = new Map(
    rows.filter((row) => row.menu_item_id === menuItemId).map((row) => [row.outlet_id, row]),
  );
  const writes: BranchRowWrite[] = [];

  for (const want of desired) {
    const plan = planBranchOverrideWrite(byOutlet.get(want.outletId), {
      is_listed: want.isListed,
      price: want.price,
    });
    if (plan.kind === "upsert") {
      writes.push({ kind: "upsert", outletId: want.outletId, menuItemId, values: plan.values });
    } else if (plan.kind === "delete") {
      writes.push({ kind: "delete", outletId: want.outletId, menuItemId });
    }
  }

  return writes;
}

/**
 * What a customer pays at a branch with the price the owner typed: the
 * branch price (or the store's), with the store-wide sale still applying
 * unless that branch opted out. Shown beside the field so a typed price is
 * never mistaken for what the till charges.
 */
export function customerPriceAt<T extends OverridableMenuItem>(
  item: T,
  current: OutletMenuOverrideRow | null,
  priceText: string,
): number {
  const parsed = parseBranchPrice(priceText);
  const base = current ?? {
    outlet_id: "",
    menu_item_id: item.id,
    ...INHERITED_BRANCH_VALUES,
  };
  const resolved = resolveItemForOutlet(item, {
    ...base,
    price: parsed.ok ? parsed.price : base.price,
  });
  return typeof resolved.discounted_price === "number" ? resolved.discounted_price : resolved.price;
}

// ─── A whole category at one branch ─────────────────────────────────────────

export type CategoryBranchCoverage = "all" | "some" | "none";

export interface CategoryBranchState {
  outletId: string;
  name: string;
  /** Dishes of the category this branch carries. */
  listedCount: number;
  total: number;
  coverage: CategoryBranchCoverage;
}

/** Per branch: how much of the category it carries. */
export function categoryBranchStates(
  productIds: readonly string[],
  branches: readonly NamedBranch[],
  index: OutletMenuIndex,
): CategoryBranchState[] {
  return branches.map((branch) => {
    const listedCount = productIds.filter((id) =>
      isItemListedAtOutlet(findOutletMenuOverride(index, branch.id, id)),
    ).length;
    const total = productIds.length;
    const coverage: CategoryBranchCoverage =
      total === 0 || listedCount === total ? "all" : listedCount === 0 ? "none" : "some";
    return { outletId: branch.id, name: branch.name, listedCount, total, coverage };
  });
}

/** The line under a branch in the category editor. */
export function describeCategoryBranch(state: CategoryBranchState): string {
  if (state.total === 0) return "No products in this category yet";
  if (state.coverage === "all") {
    return state.total === 1 ? "Sells its 1 product" : `Sells all ${state.total} products`;
  }
  if (state.coverage === "none") return "Sells none of these";
  return `Sells ${state.listedCount} of ${state.total}`;
}

/**
 * Put every dish of a category on (or off) one branch's menu, from the rows
 * the branch has for them NOW. Prices, sales and sold-out marks ride along.
 */
export function planCategoryListingWrites(
  outletId: string,
  productIds: readonly string[],
  isListed: boolean,
  rows: readonly OutletMenuOverrideRow[],
): BranchRowWrite[] {
  const byItem = new Map(
    rows.filter((row) => row.outlet_id === outletId).map((row) => [row.menu_item_id, row]),
  );
  const writes: BranchRowWrite[] = [];

  for (const menuItemId of productIds) {
    const plan = planBranchOverrideWrite(byItem.get(menuItemId), { is_listed: isListed });
    if (plan.kind === "upsert") {
      writes.push({ kind: "upsert", outletId, menuItemId, values: plan.values });
    } else if (plan.kind === "delete") {
      writes.push({ kind: "delete", outletId, menuItemId });
    }
  }

  return writes;
}
