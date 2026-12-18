jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

import {
  cleanSlugInput,
  validateAllowances,
  validateDueDay,
  validateMonthlyPrice,
  hasOwner,
  passwordError,
  sortLogins,
  suggestSlug,
  validateNewLoginForm,
  validateNewStoreForm,
  type StoreLoginRow,
} from "./store-forms";

const TENANT = "22222222-2222-4222-8222-222222222222";

describe("suggestSlug", () => {
  it("turns a name into a web address", () => {
    expect(suggestSlug("Juan's Kitchen & Café")).toBe("juans-kitchen-cafe");
    expect(suggestSlug("  Kape  Ni   Lola  ")).toBe("kape-ni-lola");
    expect(suggestSlug("!!!")).toBe("");
  });

  it("stays within 60 characters and never ends on a dash", () => {
    const slug = suggestSlug(`${"a".repeat(59)} b`);
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith("-")).toBe(false);
  });

  it("always suggests something the form accepts", () => {
    const slug = suggestSlug("Lutong Bahay 24/7");
    expect(validateNewStoreForm({ name: "Lutong Bahay 24/7", slug }).ok).toBe(true);
  });
});

describe("cleanSlugInput", () => {
  it("drops what a web address cannot hold", () => {
    expect(cleanSlugInput("My Store!")).toBe("my-store");
  });
});

describe("validateNewStoreForm", () => {
  it("accepts a name and a clean address", () => {
    expect(validateNewStoreForm({ name: " Kape ", slug: "kape" })).toEqual({ ok: true, payload: { name: "Kape", slug: "kape" } });
  });

  it("refuses what the web refuses, and the web app's own subdomains", () => {
    expect(validateNewStoreForm({ name: "K", slug: "kape" }).ok).toBe(false);
    expect(validateNewStoreForm({ name: "Kape", slug: "k" }).ok).toBe(false);
    expect(validateNewStoreForm({ name: "Kape", slug: "kape_ni" }).ok).toBe(false);
    expect(validateNewStoreForm({ name: "Kape", slug: "-kape" }).ok).toBe(false);
    expect(validateNewStoreForm({ name: "Kape", slug: "admin" }).ok).toBe(false);
    expect(validateNewStoreForm({ name: "Kape", slug: "a".repeat(61) }).ok).toBe(false);
  });
});

describe("store logins", () => {
  it("needs a valid email and a password of at least 8 characters", () => {
    expect(validateNewLoginForm(TENANT, { email: " Ana@Shop.ph ", password: "12345678", isOwner: true })).toEqual({
      ok: true,
      payload: { tenantId: TENANT, email: "ana@shop.ph", password: "12345678", isOwner: true },
    });
    expect(validateNewLoginForm(TENANT, { email: "ana", password: "12345678", isOwner: false }).ok).toBe(false);
    expect(validateNewLoginForm(TENANT, { email: "ana@shop.ph", password: "1234567", isOwner: false }).ok).toBe(false);
    expect(passwordError("x".repeat(129))).not.toBeNull();
  });

  it("lists the owner first, then by email", () => {
    const row = (email: string, isOwner: boolean): StoreLoginRow => ({
      user_id: email,
      email,
      role: "admin",
      is_owner: isOwner,
      tenant_id: TENANT,
      created_at: null,
    });
    const rows = [row("b@x.ph", false), row("c@x.ph", true), row("a@x.ph", false)];
    expect(sortLogins(rows).map((r) => r.email)).toEqual(["c@x.ph", "a@x.ph", "b@x.ph"]);
    expect(hasOwner(rows)).toBe(true);
    expect(hasOwner([row("a@x.ph", false)])).toBe(false);
  });
});

describe("store screen billing checks", () => {
  it("takes whole-peso monthly prices only", () => {
    expect(validateMonthlyPrice("649")).toEqual({ ok: true, payload: { monthlyPricePhp: 649 } });
    expect(validateMonthlyPrice("0")).toEqual({ ok: true, payload: { monthlyPricePhp: 0 } });
    expect(validateMonthlyPrice("649.5").ok).toBe(false);
    expect(validateMonthlyPrice("-1").ok).toBe(false);
    expect(validateMonthlyPrice("").ok).toBe(false);
    expect(validateMonthlyPrice("abc").ok).toBe(false);
    expect(validateMonthlyPrice("1000001").ok).toBe(false);
  });

  it("checks allowances and leaves blanks unchanged", () => {
    expect(validateAllowances({ maxOutlets: "3", maxStaffPerBranch: "" })).toEqual({
      ok: true,
      payload: { maxOutlets: 3 },
    });
    expect(validateAllowances({ maxOutlets: "", maxStaffPerBranch: "10" })).toEqual({
      ok: true,
      payload: { maxStaffPerBranch: 10 },
    });
    expect(validateAllowances({ maxOutlets: "", maxStaffPerBranch: "" }).ok).toBe(false);
    expect(validateAllowances({ maxOutlets: "0", maxStaffPerBranch: "" }).ok).toBe(false);
    expect(validateAllowances({ maxOutlets: "501", maxStaffPerBranch: "" }).ok).toBe(false);
    expect(validateAllowances({ maxOutlets: "2.5", maxStaffPerBranch: "" }).ok).toBe(false);
  });

  it("takes a real date or blank for the due day", () => {
    expect(validateDueDay("2027-01-15")).toEqual({ ok: true, payload: { anchorDate: "2027-01-15" } });
    expect(validateDueDay("  ")).toEqual({ ok: true, payload: { anchorDate: null } });
    expect(validateDueDay("2027-02-30").ok).toBe(false);
    expect(validateDueDay("15/01/2027").ok).toBe(false);
  });
});
