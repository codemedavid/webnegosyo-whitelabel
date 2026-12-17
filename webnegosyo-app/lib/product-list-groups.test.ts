import { groupProductsByCategory } from "./product-list-groups";

const categories = [
  { id: "drinks", name: "Drinks" },
  { id: "empty", name: "Empty" },
  { id: "rice", name: "Rice meals", is_active: false },
];

describe("groupProductsByCategory", () => {
  it("follows the menu's category order, skips empty sections, keeps each dish's order", () => {
    const products = [
      { id: "a", category_id: "rice" },
      { id: "b", category_id: "drinks" },
      { id: "c", category_id: "rice" },
    ];
    const groups = groupProductsByCategory(products, categories);
    expect(groups.map((g) => [g.title, g.products.map((p) => p.id)])).toEqual([
      ["Drinks", ["b"]],
      ["Rice meals", ["a", "c"]],
    ]);
    expect(groups[1].isHidden).toBe(true);
  });

  it("gathers dishes without a known category at the end instead of dropping them", () => {
    const groups = groupProductsByCategory(
      [{ id: "x", category_id: "deleted" }, { id: "y", category_id: null }],
      categories,
    );
    expect(groups).toEqual([
      { categoryId: null, title: "No category", isHidden: true, products: [{ id: "x", category_id: "deleted" }, { id: "y", category_id: null }] },
    ]);
  });

  it("loses no dish", () => {
    const products = Array.from({ length: 30 }, (_, i) => ({ id: String(i), category_id: ["drinks", "rice", "gone", null][i % 4] }));
    const total = groupProductsByCategory(products, categories).reduce((n, g) => n + g.products.length, 0);
    expect(total).toBe(30);
  });
});
