/**
 * The product editor's bookkeeping: what counts as an unsaved change, what a
 * duplicate copies, and what the save bar says.
 *
 * Plan: docs/plans/2026-11-15-app-menu-editing-and-branches.md (A).
 * Pure; the screen (`app/(main)/product/[productId].tsx`) owns the state.
 */

import type { EditorFormState, ProductInput } from "./products";
import type { ModifierGroup } from "./modifier-groups";
import { newId } from "./modifier-editor";

/** Everything the merchant can type on the form, as one comparable value. */
export interface EditorSnapshotInput {
  form: ProductInput;
  priceText: string;
  discountedPriceText: string;
  modifierGroups: readonly ModifierGroup[];
}

/** Stable key order, `undefined` dropped — two equal forms give equal strings. */
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = stable(v);
    }
    return out;
  }
  return value;
}

/**
 * A string that changes exactly when the form would save something different.
 * Prices are compared as typed, trimmed ("150" vs "150 " is no change).
 */
export function editorSnapshot(input: EditorSnapshotInput): string {
  // The typed texts below stand for price / sale price; the groups for modifier_groups.
  const fields: Partial<ProductInput> = { ...input.form };
  delete fields.price;
  delete fields.discounted_price;
  delete fields.modifier_groups;
  return JSON.stringify(
    stable({
      fields: {
        ...fields,
        name: input.form.name.trim(),
        description: (input.form.description ?? "").trim(),
      },
      price: input.priceText.trim(),
      discounted: input.discountedPriceText.trim(),
      groups: input.modifierGroups,
    }),
  );
}

/** The copy suffix, added once: duplicating "Adobo (copy)" gives "Adobo (copy 2)". */
export function copyName(name: string): string {
  const trimmed = name.trim();
  const match = /^(.*) \(copy(?: (\d+))?\)$/.exec(trimmed);
  if (!match) return `${trimmed} (copy)`;
  const next = match[2] ? Number(match[2]) + 1 : 2;
  return `${match[1]} (copy ${next})`;
}

/**
 * A new-dish form copied from an existing dish: everything the customer sees
 * (name + "(copy)", photo, price, category, choices), never its id. Choices get
 * fresh ids so nothing keyed on the original's options (option recipes) aliases
 * the copy. Ingredients and cost live on the dish's own id, so they are not
 * copied (the screen says so).
 */
export function duplicateEditorState(source: EditorFormState): EditorFormState {
  return {
    ...source,
    form: { ...source.form, name: copyName(source.form.name) },
    modifierGroups: source.modifierGroups.map((group) => ({
      ...group,
      id: newId("grp"),
      options: group.options.map((option) => ({ ...option, id: newId("opt") })),
    })),
  };
}

/** How many fields the last save attempt flagged, for the save bar's line. */
export function countProblems(...errorMaps: ReadonlyArray<Record<string, string>>): number {
  return errorMaps.reduce((total, errors) => total + Object.keys(errors).length, 0);
}

/** The save bar's line while it is showing. */
export function saveBarMessage(state: {
  isNew: boolean;
  problemCount: number;
}): string {
  if (state.problemCount > 0) {
    return state.problemCount === 1 ? "Fix 1 thing above to save" : `Fix ${state.problemCount} things above to save`;
  }
  return state.isNew ? "New product" : "Unsaved changes";
}
