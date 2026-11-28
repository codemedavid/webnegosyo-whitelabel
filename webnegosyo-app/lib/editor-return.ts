/**
 * Did the dish editor just come back from THIS dish's recipe screen?
 *
 * The editor is a persistent tab screen that reloads the dish every time it
 * is shown (menu-03), except on the way back from its own "Edit Ingredients"
 * screen, where the merchant's half-typed form must survive. A flag set when
 * leaving is not enough: leaving the recipe screen through the tab bar and
 * reopening the same dish an hour later would keep that hour-old form. So the
 * recipe screen notes when it loses focus, and the editor keeps its form only
 * when that happened a moment ago, for the same dish. One use per note.
 */

/** Blur of one screen and focus of the next land within the same transition. */
export const RECIPE_RETURN_WINDOW_MS = 1_500;

let lastRecipeLeave: { productId: string; atMs: number } | null = null;

export function noteRecipeScreenLeft(productId: string, atMs: number = Date.now()): void {
  lastRecipeLeave = { productId, atMs };
}

export function takeRecipeReturn(productId: string, atMs: number = Date.now()): boolean {
  const leave = lastRecipeLeave;
  lastRecipeLeave = null;
  return leave !== null && leave.productId === productId && atMs - leave.atMs >= 0 && atMs - leave.atMs <= RECIPE_RETURN_WINDOW_MS;
}
