/**
 * "Where it's sold" in the product and category editors.
 *
 * The money-shaped facts pinned here: a save never rewrites a branch the owner
 * did not touch; a branch's own sale, opt-out and sold-out mark survive every
 * change; a row left saying nothing is deleted (opt-out semantics, no clutter);
 * and the price shown beside a branch field is what the till will charge.
 */
import { buildOutletMenuIndex, type OutletMenuOverrideRow } from "./outlet-menu-overrides";
import { planBranchOverrideWrite } from "./branch-menu";
import {
  categoryBranchStates,
  customerPriceAt,
  describeBranchDraft,
  describeCategoryBranch,
  desiredBranches,
  draftFromOverrides,
  isEveryBranchTicked,
  isSameBranchDraft,
  parseBranchPrice,
  planCategoryListingWrites,
  planProductBranchWrites,
  setBranchPriceText,
  setBranchReach,
  tapAllBranches,
  tapBranch,
  toggleBranchPick,
  validateBranchDraft,
} from "./product-branches";

const BRANCHES = [
  { id: "pasig", name: "Pasig" },
  { id: "makati", name: "Makati" },
  { id: "qc", name: "QC" },
];

function row(outlet: string, item: string, patch: Partial<OutletMenuOverrideRow> = {}): OutletMenuOverrideRow {
  return {
    outlet_id: outlet,
    menu_item_id: item,
    is_listed: true,
    is_available: true,
    price: null,
    discounted_price: null,
    discount_cleared: false,
    ...patch,
  };
}

describe("planBranchOverrideWrite", () => {
  it("writes nothing for a branch with no row that should keep selling at the store price", () => {
    expect(planBranchOverrideWrite(null, { is_listed: true, price: null })).toEqual({ kind: "noop" });
  });

  it("writes nothing when the stored row already says it (no Store Activity noise)", () => {
    const current = row("pasig", "adobo", { is_listed: false });
    expect(planBranchOverrideWrite(current, { is_listed: false, price: null })).toEqual({ kind: "noop" });
  });

  it("keeps a branch's sold-out mark and sale when the dish is taken off its menu", () => {
    const current = row("pasig", "adobo", { is_available: false, discounted_price: 120 });
    expect(planBranchOverrideWrite(current, { is_listed: false })).toEqual({
      kind: "upsert",
      values: { is_listed: false, is_available: false, price: null, discounted_price: 120, discount_cleared: false },
    });
  });

  it("deletes a row that would say nothing once the price is cleared", () => {
    const current = row("pasig", "adobo", { price: 180 });
    expect(planBranchOverrideWrite(current, { is_listed: true, price: null })).toEqual({ kind: "delete" });
  });

  it("leaves the stored price alone when the patch does not mention it", () => {
    const current = row("pasig", "adobo", { price: 180 });
    expect(planBranchOverrideWrite(current, { is_listed: false, price: undefined })).toEqual({
      kind: "upsert",
      values: { is_listed: false, is_available: true, price: 180, discounted_price: null, discount_cleared: false },
    });
  });
});

describe("the product draft", () => {
  it("opens a new dish on All branches with blank prices", () => {
    const draft = draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([]));
    expect(draft.reach).toBe("all");
    expect(describeBranchDraft(draft, BRANCHES)).toBe("All 3 branches");
    expect(Object.values(draft.picks).every((pick) => pick.listed && pick.priceText === "")).toBe(true);
  });

  it("opens a dish missing from one branch on Only some branches, with that branch unticked", () => {
    const index = buildOutletMenuIndex([row("makati", "adobo", { is_listed: false }), row("qc", "adobo", { price: 175 })]);
    const draft = draftFromOverrides("adobo", BRANCHES, index);
    expect(draft.reach).toBe("some");
    expect(draft.picks.makati.listed).toBe(false);
    expect(draft.picks.qc.priceText).toBe("175");
    expect(describeBranchDraft(draft, BRANCHES)).toBe("2 of 3 branches");
  });

  it("names the one branch when only one sells it", () => {
    let draft = draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([]));
    draft = tapBranch(tapBranch(draft, BRANCHES, "makati"), BRANCHES, "qc");
    expect(describeBranchDraft(draft, BRANCHES)).toBe("Only Pasig");
  });

  it("ignores the ticks while All branches is chosen, but keeps them for going back", () => {
    const some = toggleBranchPick(draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([])), "qc");
    const all = setBranchReach(some, "all");
    expect(desiredBranches(all, BRANCHES).every((b) => b.isListed)).toBe(true);
    expect(setBranchReach(all, "some").picks.qc.listed).toBe(false);
  });

  it("refuses a draft that sells the dish nowhere", () => {
    let draft = draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([]));
    for (const branch of BRANCHES) draft = toggleBranchPick(draft, branch.id);
    expect(validateBranchDraft(draft, BRANCHES).branches).toMatch(/at least one branch/);
  });

  it("refuses a typed price that is not a number, only on a ticked branch", () => {
    let draft = setBranchPriceText(draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([])), "qc", "abc");
    expect(validateBranchDraft(draft, BRANCHES)["price:qc"]).toBeDefined();
    draft = toggleBranchPick(draft, "qc");
    expect(validateBranchDraft(draft, BRANCHES)).toEqual({});
    // …and an unparsable hidden price is left as stored, never cleared.
    expect(desiredBranches(draft, BRANCHES).find((b) => b.outletId === "qc")?.price).toBeUndefined();
  });

  it("reads prices the way merchants type them", () => {
    expect(parseBranchPrice("")).toEqual({ ok: true, price: null });
    expect(parseBranchPrice(" 1,250.5 ")).toEqual({ ok: true, price: 1250.5 });
    expect(parseBranchPrice("0")).toEqual({ ok: true, price: 0 });
    expect(parseBranchPrice("-1")).toEqual({ ok: false });
  });

  it("is unchanged after ticking a branch off and back on", () => {
    const start = draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([]));
    const roundTrip = setBranchReach(toggleBranchPick(toggleBranchPick(start, "qc"), "qc"), "all");
    expect(isSameBranchDraft(start, roundTrip, BRANCHES)).toBe(true);
    expect(isSameBranchDraft(start, toggleBranchPick(start, "qc"), BRANCHES)).toBe(false);
  });
});

describe("planProductBranchWrites", () => {
  it("a new dish for 2 of 3 branches writes exactly one 'not here' row", () => {
    const draft = toggleBranchPick(draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([])), "makati");
    expect(planProductBranchWrites("adobo", desiredBranches(draft, BRANCHES), [])).toEqual([
      {
        kind: "upsert",
        outletId: "makati",
        menuItemId: "adobo",
        values: { is_listed: false, is_available: true, price: null, discounted_price: null, discount_cleared: false },
      },
    ]);
  });

  it("back to All branches deletes the 'not here' row and keeps a branch price row", () => {
    const rows = [row("makati", "adobo", { is_listed: false }), row("qc", "adobo", { is_listed: false, price: 175 })];
    const draft = setBranchReach(draftFromOverrides("adobo", BRANCHES, buildOutletMenuIndex(rows)), "all");
    expect(planProductBranchWrites("adobo", desiredBranches(draft, BRANCHES), rows)).toEqual([
      { kind: "delete", outletId: "makati", menuItemId: "adobo" },
      {
        kind: "upsert",
        outletId: "qc",
        menuItemId: "adobo",
        values: { is_listed: true, is_available: true, price: 175, discounted_price: null, discount_cleared: false },
      },
    ]);
  });

  it("writes nothing when the owner changed nothing", () => {
    const rows = [row("makati", "adobo", { is_listed: false }), row("qc", "adobo", { price: 175 })];
    const draft = draftFromOverrides("adobo", BRANCHES, buildOutletMenuIndex(rows));
    expect(planProductBranchWrites("adobo", desiredBranches(draft, BRANCHES), rows)).toEqual([]);
  });

  it("plans against the rows read at save time, not the ones the screen opened with", () => {
    // Another device put a sold-out mark on QC after the editor opened.
    const draft = setBranchPriceText(draftFromOverrides("adobo", BRANCHES, buildOutletMenuIndex([])), "qc", "190");
    const fresh = [row("qc", "adobo", { is_available: false })];
    expect(planProductBranchWrites("adobo", desiredBranches(draft, BRANCHES), fresh)).toEqual([
      {
        kind: "upsert",
        outletId: "qc",
        menuItemId: "adobo",
        values: { is_listed: true, is_available: false, price: 190, discounted_price: null, discount_cleared: false },
      },
    ]);
  });
});

describe("customerPriceAt", () => {
  const dish = { id: "adobo", price: 150, discounted_price: 130 as number | null };

  it("shows the store sale still applying over a typed branch price", () => {
    expect(customerPriceAt(dish, null, "170")).toBe(130);
  });

  it("shows the typed price where the branch opted out of the sale", () => {
    expect(customerPriceAt(dish, row("qc", "adobo", { discount_cleared: true }), "170")).toBe(170);
  });

  it("shows the store price when the field is blank", () => {
    expect(customerPriceAt({ ...dish, discounted_price: null }, null, "")).toBe(150);
  });
});

describe("a category at one branch", () => {
  const dishes = ["adobo", "sinigang", "kare-kare"];
  const rows = [row("makati", "adobo", { is_listed: false }), row("qc", "adobo", { is_listed: false }), row("qc", "sinigang", { is_listed: false }), row("qc", "kare-kare", { is_listed: false, price: 300 })];

  it("says how much of the category each branch carries", () => {
    const states = categoryBranchStates(dishes, BRANCHES, buildOutletMenuIndex(rows));
    expect(states.map((s) => [s.outletId, s.coverage, describeCategoryBranch(s)])).toEqual([
      ["pasig", "all", "Sells all 3 products"],
      ["makati", "some", "Sells 2 of 3"],
      ["qc", "none", "Sells none of these"],
    ]);
  });

  it("selling the whole category at QC removes the bare rows and keeps the priced one", () => {
    expect(planCategoryListingWrites("qc", dishes, true, rows)).toEqual([
      { kind: "delete", outletId: "qc", menuItemId: "adobo" },
      { kind: "delete", outletId: "qc", menuItemId: "sinigang" },
      {
        kind: "upsert",
        outletId: "qc",
        menuItemId: "kare-kare",
        values: { is_listed: true, is_available: true, price: 300, discounted_price: null, discount_cleared: false },
      },
    ]);
  });

  it("stopping the category at Makati touches only the dishes it still sells", () => {
    expect(planCategoryListingWrites("makati", dishes, false, rows).map((w) => w.menuItemId)).toEqual([
      "sinigang",
      "kare-kare",
    ]);
  });
});

describe("the checklist taps", () => {
  const fresh = () => draftFromOverrides(null, BRANCHES, buildOutletMenuIndex([]));

  it("unticking one branch under All branches means every branch but that one", () => {
    // Stale ticks from an earlier "some" do not leak back in.
    const stale = setBranchReach(toggleBranchPick(fresh(), "pasig"), "all");
    const draft = tapBranch(stale, BRANCHES, "qc");
    expect(desiredBranches(draft, BRANCHES).map((b) => [b.outletId, b.isListed])).toEqual([
      ["pasig", true],
      ["makati", true],
      ["qc", false],
    ]);
  });

  it("the All branches box clears every tick when all are on, and ticks all otherwise", () => {
    const cleared = tapAllBranches(fresh(), BRANCHES);
    expect(isEveryBranchTicked(cleared, BRANCHES)).toBe(false);
    expect(desiredBranches(cleared, BRANCHES).some((b) => b.isListed)).toBe(false);
    expect(isEveryBranchTicked(tapAllBranches(cleared, BRANCHES), BRANCHES)).toBe(true);
  });

  it("ticking the last missing branch reads as All branches", () => {
    const draft = tapBranch(tapBranch(fresh(), BRANCHES, "qc"), BRANCHES, "qc");
    expect(isEveryBranchTicked(draft, BRANCHES)).toBe(true);
    expect(describeBranchDraft(draft, BRANCHES)).toBe("All 3 branches");
  });
});
