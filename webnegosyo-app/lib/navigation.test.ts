import {
  newCampaignFromPresetHref,
  productHref,
  newProductHref,
  productPerformanceHref,
  NEW_PRODUCT_ID,
  ingredientHref,
  ingredientEditorHref,
  NEW_INGREDIENT_ID,
} from "./navigation";

/**
 * Regression guard for the "Unmatched Route" crash when opening a product from
 * Product Management. The bug: navigation used the object href form with the
 * `(main)` group baked into `pathname` plus a `[productId]` template, which
 * expo-router v6 + typedRoutes failed to resolve, dropping the user on the
 * built-in not-found screen. The proven-working pattern (used by order detail)
 * is a fully-substituted string href. These tests lock that contract in.
 */
describe("productHref", () => {
  it("builds a fully-substituted string path for an existing product", () => {
    // Arrange
    const productId = "abc-123";

    // Act
    const href = productHref(productId);

    // Assert
    expect(href).toBe("/(main)/product/abc-123");
  });

  it("never leaks the unsubstituted [productId] template", () => {
    // Act
    const href = productHref("xyz-789");

    // Assert — a leaked template is exactly what triggers Unmatched Route
    expect(href).not.toContain("[productId]");
  });

  it("routes to the editor in create mode via the sentinel id", () => {
    // Act
    const href = productHref(NEW_PRODUCT_ID);

    // Assert
    expect(href).toBe("/(main)/product/new");
  });

  it("encodes ids that contain URL-unsafe characters", () => {
    // Act
    const href = productHref("a b/c");

    // Assert
    expect(href).toBe("/(main)/product/a%20b%2Fc");
  });
});

describe("productPerformanceHref", () => {
  it("interpolates the product and the period into one string href", () => {
    expect(productPerformanceHref("abc-123", "7d")).toBe("/(main)/product-performance/abc-123?period=7d");
  });

  it("encodes an id that is not URL-safe", () => {
    expect(productPerformanceHref("a/b", "today")).toBe("/(main)/product-performance/a%2Fb?period=today");
  });
});

describe("ingredient hrefs", () => {
  it("builds the ingredient page path with the id interpolated", () => {
    expect(ingredientHref("abc-123")).toBe("/(main)/ingredient/abc-123");
  });

  it("builds the editor path, with 'new' for create mode", () => {
    expect(ingredientEditorHref("abc")).toBe("/(main)/ingredient/edit/abc");
    expect(ingredientEditorHref(NEW_INGREDIENT_ID)).toBe("/(main)/ingredient/edit/new");
  });

  it("encodes characters that would break the path", () => {
    expect(ingredientHref("a/b")).toBe("/(main)/ingredient/a%2Fb");
  });
});

describe("newCampaignFromPresetHref", () => {
  it("opens the campaign editor in create mode with the preset named", () => {
    expect(newCampaignFromPresetHref("second_visit")).toBe("/(main)/campaign/new?preset=second_visit");
  });
});

describe("newProductHref", () => {
  it("is the plain create route without a preset", () => {
    expect(newProductHref()).toBe("/(main)/product/new");
  });

  it("carries a starting category and a dish to copy", () => {
    expect(newProductHref({ categoryId: "c 1" })).toBe("/(main)/product/new?categoryId=c%201");
    expect(newProductHref({ categoryId: "c1", copyFrom: "p1" })).toBe(
      "/(main)/product/new?categoryId=c1&copyFrom=p1",
    );
  });
});
