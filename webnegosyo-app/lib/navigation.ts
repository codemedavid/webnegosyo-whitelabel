/**
 * Centralized route href builders for the (main) tab tree.
 *
 * These return fully-substituted string paths. expo-router v6 with
 * `typedRoutes` fails to resolve the object href form when a group segment
 * (e.g. `(main)`) is combined with a `[param]` template in `pathname`, landing
 * the user on the built-in "Unmatched Route" screen. String hrefs with the
 * param already interpolated resolve reliably — the same pattern order detail
 * navigation already uses successfully.
 */

import type { OptionTargetType } from "./recipe-target";

/**
 * Where the product and category editors go back to. The tab navigator's own
 * Back goes Home (lib/return-to.ts), which is never where an editor came from.
 */
export const PRODUCTS_HREF = "/(main)/product-management" as const;
export const CATEGORIES_HREF = "/(main)/categories" as const;

/** Sentinel productId that puts the editor screen into create mode. */
export const NEW_PRODUCT_ID = "new" as const;

/**
 * Build the href for the product editor screen.
 *
 * The return type is the template-literal shape that expo-router's generated
 * typed-routes `Href` union exposes for the `product/[productId]` dynamic
 * route, so `router.push`/`router.replace` accept it without a cast.
 *
 * @param productId an existing product id, or {@link NEW_PRODUCT_ID} to create.
 */
export function productHref(productId: string): `/(main)/product/${string}` {
  return `/(main)/product/${encodeURIComponent(productId)}`;
}

/**
 * The product editor in create mode, optionally starting in a category (the
 * "+ Add" on a category heading) or as a copy of an existing dish (Duplicate).
 */
export function newProductHref(
  preset: { categoryId?: string | null; copyFrom?: string | null } = {},
): `/(main)/product/${string}` {
  const query: string[] = [];
  if (preset.categoryId) query.push(`categoryId=${encodeURIComponent(preset.categoryId)}`);
  if (preset.copyFrom) query.push(`copyFrom=${encodeURIComponent(preset.copyFrom)}`);
  const base = productHref(NEW_PRODUCT_ID);
  return query.length === 0 ? base : `${base}?${query.join("&")}`;
}

/**
 * Build the href for a product's sales performance page, opened on `period`
 * ("today", "yesterday", "7d" or "30d").
 */
export function productPerformanceHref(
  productId: string,
  period: string
): `/(main)/product-performance/${string}` {
  return `/(main)/product-performance/${encodeURIComponent(productId)}?period=${encodeURIComponent(period)}`;
}

/**
 * Build the href for a product's recipe (ingredients) editor.
 *
 * @param productId the menu item whose recipe is being edited.
 */
export function recipeHref(
  productId: string,
  choice?: { kind: OptionTargetType; optionId: string },
): `/(main)/product/recipe/${string}` {
  const dish = `/(main)/product/recipe/${encodeURIComponent(productId)}` as const;
  if (!choice) return dish;
  // A choice's recipe opens the same editor, aimed at that choice's target.
  return `${dish}?kind=${encodeURIComponent(choice.kind)}&option=${encodeURIComponent(choice.optionId)}`;
}

/** Sentinel methodId that puts the payment method editor into create mode. */
export const NEW_PAYMENT_METHOD_ID = "new" as const;

/**
 * Build the href for the payment method editor screen.
 *
 * @param methodId an existing method id, or {@link NEW_PAYMENT_METHOD_ID}.
 */
export function paymentMethodHref(methodId: string): `/(main)/payment/${string}` {
  return `/(main)/payment/${encodeURIComponent(methodId)}`;
}

/** Sentinel voucherId that puts the voucher editor into create mode. */
export const NEW_VOUCHER_ID = "new" as const;

/**
 * Build the href for the voucher editor screen.
 *
 * @param voucherId an existing voucher id, or {@link NEW_VOUCHER_ID}.
 */
export function voucherHref(voucherId: string): `/(main)/voucher/${string}` {
  return `/(main)/voucher/${encodeURIComponent(voucherId)}`;
}

/** Sentinel campaignId that puts the SMS campaign editor into create mode. */
export const NEW_CAMPAIGN_ID = "new" as const;

/**
 * Build the href for the SMS follow-up campaign editor.
 *
 * @param campaignId an existing campaign id, or {@link NEW_CAMPAIGN_ID}.
 */
export function campaignHref(campaignId: string): `/(main)/campaign/${string}` {
  return `/(main)/campaign/${encodeURIComponent(campaignId)}`;
}

/** The editor in create mode with a preset already filled in (Reports dashboard moves). */
export function newCampaignFromPresetHref(presetId: string): `/(main)/campaign/${string}` {
  return `/(main)/campaign/${NEW_CAMPAIGN_ID}?preset=${encodeURIComponent(presetId)}`;
}

/** Sentinel categoryId that puts the category editor into create mode. */
export const NEW_CATEGORY_ID = "new" as const;

/**
 * Build the href for the category editor screen.
 *
 * @param categoryId an existing category id, or {@link NEW_CATEGORY_ID}.
 */
export function categoryHref(categoryId: string): `/(main)/category/${string}` {
  return `/(main)/category/${encodeURIComponent(categoryId)}`;
}

/**
 * Build the href for one loyalty member's profile.
 *
 * Keyed by the IDENTITY key (`phone:+63…`), not a customer id: a stamp card
 * can exist before the customer profile row that would name it, and the
 * balance tables are keyed by the phone throughout.
 */
export function loyaltyMemberHref(customerKey: string): `/(main)/loyalty-member/${string}` {
  return `/(main)/loyalty-member/${encodeURIComponent(customerKey)}`;
}

/**
 * Build the href for one guest's profile, opened from the Customers list.
 *
 * Keyed by the `customers` row id, unlike `loyaltyMemberHref`: every guest on
 * the list has a row, but not every one has a phone or a stamp card.
 */
export function customerHref(customerId: string): `/(main)/customer/${string}` {
  return `/(main)/customer/${encodeURIComponent(customerId)}`;
}

/** Sentinel ingredientId that puts the ingredient editor into create mode. */
export const NEW_INGREDIENT_ID = "new" as const;

/**
 * Build the href for one ingredient's page (stock, actions, history).
 *
 * @param ingredientId the `inventory_items` id.
 */
export function ingredientHref(ingredientId: string): `/(main)/ingredient/${string}` {
  return `/(main)/ingredient/${encodeURIComponent(ingredientId)}`;
}

/**
 * Build the href for the ingredient editor.
 *
 * @param ingredientId an existing ingredient id, or {@link NEW_INGREDIENT_ID}.
 */
export function ingredientEditorHref(ingredientId: string): `/(main)/ingredient/edit/${string}` {
  return `/(main)/ingredient/edit/${encodeURIComponent(ingredientId)}`;
}

/**
 * The Texts hub (automatic SMS automations), opened on one of its tabs.
 * `resume` names the automation a fix was made for (the review link), so the
 * hub can offer the way back to it once the fix is saved.
 */
export function textsHref(
  tab?: "automations" | "activity" | "rules",
  resume?: "review_request",
): `/(main)/texts${string}` {
  if (!tab) return "/(main)/texts";
  return resume ? `/(main)/texts?tab=${tab}&resume=${resume}` : `/(main)/texts?tab=${tab}`;
}

/** The automation editor for one recipe; a store has at most one per recipe. */
export function automationHref(recipe: string): `/(main)/automation/${string}` {
  return `/(main)/automation/${encodeURIComponent(recipe)}`;
}

/** The store's Messenger conversations, opened from the Orders header. */
export const CHATS_HREF = "/(main)/chats" as const;

/**
 * Build the href for one customer's Messenger chat.
 *
 * Keyed by the `messenger_sessions` row id, never the customer's Messenger id:
 * a route sits in navigation state and crash reports.
 */
export function chatHref(sessionId: string): `/(main)/chat/${string}` {
  return `/(main)/chat/${encodeURIComponent(sessionId)}`;
}
