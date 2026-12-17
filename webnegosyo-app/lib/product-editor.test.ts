jest.mock("./supabase", () => ({ supabase: {} }));

import { EMPTY_PRODUCT_INPUT } from "./products";
import {
  copyName,
  countProblems,
  duplicateEditorState,
  editorSnapshot,
  saveBarMessage,
} from "./product-editor";

const base = {
  form: { ...EMPTY_PRODUCT_INPUT, name: "Adobo", category_id: "c1" },
  priceText: "150",
  discountedPriceText: "",
  modifierGroups: [],
};

describe("editorSnapshot", () => {
  it("is equal for forms that would save the same thing", () => {
    expect(editorSnapshot(base)).toBe(
      editorSnapshot({ ...base, priceText: "150 ", form: { ...base.form, name: "Adobo " } }),
    );
  });

  it("changes when a field the merchant can see changes", () => {
    expect(editorSnapshot(base)).not.toBe(editorSnapshot({ ...base, priceText: "155" }));
    expect(editorSnapshot(base)).not.toBe(
      editorSnapshot({ ...base, form: { ...base.form, is_featured: true } }),
    );
  });

  it("does not care about key order or an absent optional switch", () => {
    const { category_id: categoryId, ...rest } = base.form;
    const reordered = { category_id: categoryId, ...rest, gov_discount_eligible: undefined };
    expect(editorSnapshot({ ...base, form: reordered })).toBe(editorSnapshot(base));
  });
});

describe("duplicating", () => {
  it("names the copy once, then counts", () => {
    expect(copyName("Adobo")).toBe("Adobo (copy)");
    expect(copyName("Adobo (copy)")).toBe("Adobo (copy 2)");
    expect(copyName("Adobo (copy 2)")).toBe("Adobo (copy 3)");
  });

  it("copies the choices with fresh ids, leaving the original untouched", () => {
    const group = {
      id: "g1",
      name: "Size",
      display_order: 0,
      min_select: 1,
      max_select: 1,
      options: [{ id: "o1", name: "Large", price_modifier: 20, display_order: 0 }],
    };
    const source = { ...base, modifierGroups: [group] };
    const copy = duplicateEditorState(source);
    expect(copy.form.name).toBe("Adobo (copy)");
    expect(copy.modifierGroups[0].id).not.toBe("g1");
    expect(copy.modifierGroups[0].options[0].id).not.toBe("o1");
    expect(copy.modifierGroups[0].options[0].name).toBe("Large");
    expect(source.modifierGroups[0].id).toBe("g1");
  });
});

describe("the save bar", () => {
  it("says what stops the save", () => {
    expect(saveBarMessage({ isNew: false, problemCount: countProblems({ name: "x" }, { a: "y" }) })).toBe(
      "Fix 2 things above to save",
    );
    expect(saveBarMessage({ isNew: false, problemCount: 0 })).toBe("Unsaved changes");
    expect(saveBarMessage({ isNew: true, problemCount: 0 })).toBe("New product");
  });
});
