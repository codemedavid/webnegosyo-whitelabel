jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { webAppUrl: "https://web.test/" } } },
}));

import { existsSync, readFileSync } from "fs";
import { join } from "path";
import {
  DEFAULT_INVITE_EXPIRY_DAYS,
  EXPIRY_OPTIONS,
  INVITE_EXPIRY_DAYS,
  PAYMENT_TERMS,
  PAYMENT_TERM_OPTIONS,
  canRevokeInvite,
  canSendSetupLink,
  fullLink,
  inviteStatus,
  inviteStatusLine,
  paymentTermLabel,
  shareMessage,
  validatePaidCustomerForm,
  validateSignupLinkForm,
  type InviteRow,
} from "./links";

const WEB_SRC = join(__dirname, "..", "..", "..", "src");
const NOW = Date.parse("2026-12-15T04:00:00.000Z");

function invite(overrides: Partial<InviteRow> = {}): InviteRow {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    label: "Juan's Kitchen",
    paymentTerm: "monthly_subscription",
    notes: null,
    expiresAt: "2027-01-14T04:00:00.000Z",
    claimedAt: null,
    revokedAt: null,
    checkoutLeadId: null,
    createdAt: "2026-12-15T04:00:00.000Z",
    ...overrides,
  };
}

/** The quoted strings of an `export const NAME = [ ... ]` list in a web source file. */
function webList(relativePath: string, name: string): string[] | null {
  const file = join(WEB_SRC, relativePath);
  if (!existsSync(file)) return null;
  const source = readFileSync(file, "utf8");
  const match = new RegExp(`export const ${name} = \\[([^\\]]*)\\]`).exec(source);
  if (!match) return null;
  return match[1].split(",").map((part) => part.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
}

describe("mirrors of the web's lists", () => {
  it("offers the same plans as the web", () => {
    const web = webList("lib/checkout-leads/payment-terms.ts", "CHECKOUT_PAYMENT_TERMS");
    if (web) expect([...PAYMENT_TERMS]).toEqual(web);
    expect(PAYMENT_TERM_OPTIONS.map((option) => option.key)).toEqual([...PAYMENT_TERMS]);
  });

  it("offers the same expiry choices as the web", () => {
    const web = webList("lib/onboarding/invites/status.ts", "INVITE_EXPIRY_DAYS");
    if (web) expect(INVITE_EXPIRY_DAYS.map(String)).toEqual(web);
    expect(EXPIRY_OPTIONS.map((option) => option.key)).toEqual(["7", "14", "30", "90"]);
    expect(EXPIRY_OPTIONS.map((option) => option.key)).toContain(String(DEFAULT_INVITE_EXPIRY_DAYS));
  });
});

describe("paymentTermLabel", () => {
  it("words a known plan, shows an unknown one raw and a missing one as nothing", () => {
    expect(paymentTermLabel("monthly_subscription")).toBe("Monthly plan");
    expect(paymentTermLabel("future_plan")).toBe("future_plan");
    expect(paymentTermLabel(null)).toBe("");
  });
});

describe("fullLink", () => {
  it("joins the web address and the path without a double slash", () => {
    expect(fullLink("/join/abc")).toBe("https://web.test/join/abc");
    expect(fullLink("onboarding/tok", "https://www.example.com/")).toBe("https://www.example.com/onboarding/tok");
  });
});

describe("shareMessage", () => {
  const link = "https://web.test/onboarding/tok";

  it("puts the link in the message and greets by first name", () => {
    const message = shareMessage("setup", link, "  Juan dela Cruz ");
    expect(message).toContain(link);
    expect(message.startsWith("Hi Juan!")).toBe(true);
    expect(message).toContain("14 days");
  });

  it("greets plainly without a name", () => {
    expect(shareMessage("signup", link).startsWith("Hi!")).toBe(true);
  });

  it("has no emoji", () => {
    for (const kind of ["signup", "setup"] as const) {
      expect(shareMessage(kind, link, "Ana")).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});

describe("invite status", () => {
  it("reads a fresh link as active and offers to turn it off", () => {
    expect(inviteStatus(invite(), NOW)).toBe("active");
    expect(inviteStatusLine(invite(), NOW)).toMatch(/^Not used yet, expires 14 Jan 2027$/);
    expect(canRevokeInvite(invite(), NOW)).toBe(true);
  });

  it("keeps a used link used even after it was turned off or expired", () => {
    const used = invite({ claimedAt: "2026-12-16T04:00:00.000Z", revokedAt: "2026-12-17T04:00:00.000Z", expiresAt: "2026-12-01T00:00:00.000Z" });
    expect(inviteStatus(used, NOW)).toBe("used");
    expect(canRevokeInvite(used, NOW)).toBe(false);
  });

  it("reads turned off before expired", () => {
    expect(inviteStatus(invite({ revokedAt: "2026-12-10T00:00:00.000Z", expiresAt: "2026-12-11T00:00:00.000Z" }), NOW)).toBe("revoked");
    expect(inviteStatus(invite({ expiresAt: "2026-12-15T04:00:00.000Z" }), NOW)).toBe("expired");
  });
});

describe("canSendSetupLink", () => {
  it("is only for paid leads, as on the web", () => {
    expect(canSendSetupLink("paid")).toBe(true);
    expect(canSendSetupLink("live")).toBe(true);
    expect(canSendSetupLink("new")).toBe(false);
    expect(canSendSetupLink(null)).toBe(false);
  });
});

describe("validateSignupLinkForm", () => {
  const good = { label: " Juan's Kitchen ", paymentTerm: "monthly_subscription", expiry: "30", notes: "" };

  it("builds the strict payload the web takes, leaving out empty notes", () => {
    expect(validateSignupLinkForm(good)).toEqual({
      ok: true,
      payload: { label: "Juan's Kitchen", payment_term: "monthly_subscription", expires_in_days: 30 },
    });
    const withNotes = validateSignupLinkForm({ ...good, notes: " paid cash " });
    expect(withNotes.ok && withNotes.payload.notes).toBe("paid cash");
  });

  it("refuses what the web refuses", () => {
    expect(validateSignupLinkForm({ ...good, label: "J" }).ok).toBe(false);
    expect(validateSignupLinkForm({ ...good, label: "x".repeat(121) }).ok).toBe(false);
    expect(validateSignupLinkForm({ ...good, paymentTerm: "free" }).ok).toBe(false);
    expect(validateSignupLinkForm({ ...good, expiry: "45" }).ok).toBe(false);
    expect(validateSignupLinkForm({ ...good, notes: "x".repeat(1001) }).ok).toBe(false);
  });
});

describe("validatePaidCustomerForm", () => {
  const good = {
    name: " Juan dela Cruz ",
    businessName: "Juan's Kitchen",
    email: " Juan@Example.com ",
    phone: "0917 123 4567",
    paymentTerm: "six_month_full",
    notes: "",
  };

  it("builds the strict payload the web takes", () => {
    expect(validatePaidCustomerForm(good)).toEqual({
      ok: true,
      payload: {
        name: "Juan dela Cruz",
        business_name: "Juan's Kitchen",
        email: "juan@example.com",
        phone: "0917 123 4567",
        payment_term: "six_month_full",
      },
    });
  });

  it("refuses what the web refuses", () => {
    expect(validatePaidCustomerForm({ ...good, name: "J" }).ok).toBe(false);
    expect(validatePaidCustomerForm({ ...good, businessName: "" }).ok).toBe(false);
    expect(validatePaidCustomerForm({ ...good, email: "juan@" }).ok).toBe(false);
    expect(validatePaidCustomerForm({ ...good, phone: "12345" }).ok).toBe(false);
    expect(validatePaidCustomerForm({ ...good, phone: "1".repeat(31) }).ok).toBe(false);
    expect(validatePaidCustomerForm({ ...good, paymentTerm: "" }).ok).toBe(false);
  });
});
