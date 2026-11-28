import { RECIPE_RETURN_WINDOW_MS, noteRecipeScreenLeft, takeRecipeReturn } from "./editor-return";

describe("coming back from the recipe screen", () => {
  it("keeps the editor's form right after this dish's recipe screen closed", () => {
    noteRecipeScreenLeft("dish-a", 1_000);
    expect(takeRecipeReturn("dish-a", 1_200)).toBe(true);
  });

  it("is used once", () => {
    noteRecipeScreenLeft("dish-a", 1_000);
    expect(takeRecipeReturn("dish-a", 1_100)).toBe(true);
    expect(takeRecipeReturn("dish-a", 1_150)).toBe(false);
  });

  it("does not keep it when the recipe screen was left long ago (tab bar, then back later)", () => {
    noteRecipeScreenLeft("dish-a", 1_000);
    expect(takeRecipeReturn("dish-a", 1_000 + RECIPE_RETURN_WINDOW_MS + 1)).toBe(false);
  });

  it("does not keep it for another dish", () => {
    noteRecipeScreenLeft("dish-a", 1_000);
    expect(takeRecipeReturn("dish-b", 1_100)).toBe(false);
  });

  it("does not keep it when the recipe screen never opened", () => {
    expect(takeRecipeReturn("dish-a", 5_000)).toBe(false);
  });
});
