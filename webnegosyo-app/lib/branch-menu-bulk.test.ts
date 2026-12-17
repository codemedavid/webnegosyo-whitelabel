/**
 * The many-rows writes behind "Where it's sold" (product editor) and the
 * category editor's per-branch switch.
 *
 * Row-level security refuses silently: an upsert or delete the database turns
 * away can come back with no error and fewer rows. Every statement here asks
 * for its rows back and a short answer must throw, or the editor says "Saved"
 * about a menu the branch is still selling from.
 */

const from = jest.fn();
const rpc = jest.fn();

jest.mock("./supabase", () => ({
  supabase: {
    get from() {
      return from;
    },
    get rpc() {
      return rpc;
    },
  },
}));

import {
  BRANCH_WRITE_REFUSED_MESSAGE,
  applyBranchRowWrites,
  limitNewProductToMyBranch,
  saveProductBranches,
  setCategoryBranchListing,
} from "./branch-menu-service";

interface Call {
  method: string;
  args: unknown[];
}

/** A chain that records every call and resolves to `result`. */
function chain(result: { data: unknown; error: unknown }, calls: Call[]) {
  const settled = Promise.resolve(result);
  const builder: Record<string, unknown> = {};
  ["select", "eq", "in", "upsert", "delete"].forEach((method) => {
    builder[method] = jest.fn((...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    });
  });
  builder.then = settled.then.bind(settled);
  return builder;
}

const VALUES = { is_listed: false, is_available: true, price: null, discounted_price: null, discount_cleared: false };

beforeEach(() => {
  from.mockReset();
  rpc.mockReset();
});

describe("applyBranchRowWrites", () => {
  it("sends one upsert for every kept row and asks for the rows back", async () => {
    const calls: Call[] = [];
    from.mockImplementationOnce(() => chain({ data: [{}, {}], error: null }, calls));

    await applyBranchRowWrites("t1", [
      { kind: "upsert", outletId: "a", menuItemId: "adobo", values: VALUES },
      { kind: "upsert", outletId: "b", menuItemId: "adobo", values: VALUES },
    ]);

    const upsert = calls.find((c) => c.method === "upsert");
    expect(upsert?.args[0]).toEqual([
      { tenant_id: "t1", outlet_id: "a", menu_item_id: "adobo", ...VALUES },
      { tenant_id: "t1", outlet_id: "b", menu_item_id: "adobo", ...VALUES },
    ]);
    expect(upsert?.args[1]).toEqual({ onConflict: "outlet_id,menu_item_id" });
    expect(calls.some((c) => c.method === "select")).toBe(true);
  });

  it("throws when the database wrote fewer rows than asked", async () => {
    from.mockImplementationOnce(() => chain({ data: [{}], error: null }, []));
    await expect(
      applyBranchRowWrites("t1", [
        { kind: "upsert", outletId: "a", menuItemId: "adobo", values: VALUES },
        { kind: "upsert", outletId: "b", menuItemId: "adobo", values: VALUES },
      ]),
    ).rejects.toThrow(BRANCH_WRITE_REFUSED_MESSAGE);
  });

  it("names a 42501 refusal in words the merchant can act on", async () => {
    from.mockImplementationOnce(() => chain({ data: null, error: { code: "42501", message: "new row violates row-level security" } }, []));
    await expect(
      applyBranchRowWrites("t1", [{ kind: "upsert", outletId: "b", menuItemId: "adobo", values: VALUES }]),
    ).rejects.toThrow(BRANCH_WRITE_REFUSED_MESSAGE);
  });

  it("deletes grouped by branch and throws when a delete matched nothing", async () => {
    const calls: Call[] = [];
    from.mockImplementationOnce(() => chain({ data: [], error: null }, calls));
    await expect(
      applyBranchRowWrites("t1", [{ kind: "delete", outletId: "a", menuItemId: "adobo" }]),
    ).rejects.toThrow(BRANCH_WRITE_REFUSED_MESSAGE);
    expect(calls.filter((c) => c.method === "in")[0].args).toEqual(["menu_item_id", ["adobo"]]);
  });

  it("sends nothing when there is nothing to write", async () => {
    await applyBranchRowWrites("t1", []);
    expect(from).not.toHaveBeenCalled();
  });
});

describe("saveProductBranches", () => {
  it("reads the dish's rows first, then writes only the branch that changes", async () => {
    const readCalls: Call[] = [];
    const writeCalls: Call[] = [];
    from
      .mockImplementationOnce(() => chain({ data: [], error: null }, readCalls))
      .mockImplementationOnce(() => chain({ data: [{}], error: null }, writeCalls));

    await saveProductBranches("t1", "adobo", [
      { outletId: "a", isListed: true, price: null },
      { outletId: "b", isListed: false, price: null },
    ]);

    expect(readCalls.filter((c) => c.method === "eq").map((c) => c.args)).toEqual([
      ["tenant_id", "t1"],
      ["menu_item_id", "adobo"],
    ]);
    expect((writeCalls.find((c) => c.method === "upsert")?.args[0] as unknown[]).length).toBe(1);
  });

  it("writes nothing when the read fails (never plans against no rows)", async () => {
    from.mockImplementationOnce(() => chain({ data: null, error: { message: "timeout" } }, []));
    await expect(
      saveProductBranches("t1", "adobo", [{ outletId: "b", isListed: false, price: null }]),
    ).rejects.toThrow("timeout");
    expect(from).toHaveBeenCalledTimes(1);
  });
});

describe("setCategoryBranchListing", () => {
  it("returns 0 and writes nothing when the branch already matches", async () => {
    from.mockImplementationOnce(() => chain({ data: [], error: null }, []));
    await expect(setCategoryBranchListing("t1", "a", ["adobo", "sinigang"], true)).resolves.toBe(0);
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("counts the dishes it took off the branch", async () => {
    from
      .mockImplementationOnce(() => chain({ data: [], error: null }, []))
      .mockImplementationOnce(() => chain({ data: [{}, {}], error: null }, []));
    await expect(setCategoryBranchListing("t1", "a", ["adobo", "sinigang"], false)).resolves.toBe(2);
  });
});

describe("limitNewProductToMyBranch", () => {
  it("calls the database function with the dish id and returns the rows it wrote", async () => {
    rpc.mockResolvedValueOnce({ data: 2, error: null });
    await expect(limitNewProductToMyBranch("adobo")).resolves.toBe(2);
    expect(rpc).toHaveBeenCalledWith("limit_menu_item_to_my_branch", { p_menu_item_id: "adobo" });
  });

  it("throws the database's refusal", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "only a dish you just added can be limited to your branch" } });
    await expect(limitNewProductToMyBranch("adobo")).rejects.toThrow(/just added/);
  });
});
