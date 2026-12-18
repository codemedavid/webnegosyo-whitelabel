/**
 * The "New store" and "Store logins" forms' checks. Pure.
 *
 * The web re-checks everything (src/app/api/superadmin/bridge-handlers.ts); these
 * mirror its limits so a mistake is caught before a round trip.
 */

import { isEmail, type FormResult } from "./links";

// ---- New store ----

const SLUG_MAX = 60;
/** Subdomains the web serves itself; mirrors RESERVED_SLUGS in lib/tenant-form.ts. */
const RESERVED_SLUGS = ["www", "superadmin", "app", "admin"];

/** "Juan's Kitchen & Café" -> "juans-kitchen-cafe". Empty when nothing usable is left. */
export function suggestSlug(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
}

/** Keeps only what a web address may hold while someone types. */
export function cleanSlugInput(value: string): string {
  return value.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, SLUG_MAX);
}

export interface NewStorePayload {
  name: string;
  slug: string;
}

export function validateNewStoreForm(values: { name: string; slug: string }): FormResult<NewStorePayload> {
  const name = values.name.trim();
  if (name.length < 2) return { ok: false, error: "Enter the store's name." };
  if (name.length > 120) return { ok: false, error: "Keep the name under 120 characters." };
  const slug = values.slug.trim().toLowerCase();
  if (slug.length < 2) return { ok: false, error: "Enter a web address of at least 2 characters." };
  if (slug.length > SLUG_MAX) return { ok: false, error: "Keep the web address under 60 characters." };
  if (!/^[a-z0-9-]+$/.test(slug)) {
    return { ok: false, error: "Use only lowercase letters, numbers and dashes in the web address." };
  }
  if (slug.startsWith("-") || slug.endsWith("-")) {
    return { ok: false, error: "The web address cannot start or end with a dash." };
  }
  if (RESERVED_SLUGS.includes(slug)) return { ok: false, error: `"${slug}" is taken by the web app. Pick another.` };
  return { ok: true, payload: { name, slug } };
}

// ---- Store logins ----

/** One row of `staff-list` (TenantUser in src/actions/users.ts). */
export interface StoreLoginRow {
  user_id: string;
  email: string;
  role: string;
  is_owner: boolean;
  tenant_id: string;
  created_at: string | null;
}

export const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

export function passwordError(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters for the password.`;
  if (password.length > PASSWORD_MAX) return `Keep the password under ${PASSWORD_MAX} characters.`;
  return null;
}

export interface NewLoginPayload {
  tenantId: string;
  email: string;
  password: string;
  isOwner: boolean;
}

export function validateNewLoginForm(
  tenantId: string,
  values: { email: string; password: string; isOwner: boolean },
): FormResult<NewLoginPayload> {
  const email = values.email.trim().toLowerCase();
  if (!isEmail(email)) return { ok: false, error: "Enter a valid email." };
  const problem = passwordError(values.password);
  if (problem) return { ok: false, error: problem };
  return { ok: true, payload: { tenantId, email, password: values.password, isOwner: values.isOwner } };
}

/** A store has exactly one owner; the web refuses a second. */
export function hasOwner(rows: readonly StoreLoginRow[]): boolean {
  return rows.some((row) => row.is_owner);
}

/** Owner first, then by email, so the list reads the same every time. */
export function sortLogins(rows: readonly StoreLoginRow[]): StoreLoginRow[] {
  return [...rows].sort((a, b) => {
    if (a.is_owner !== b.is_owner) return a.is_owner ? -1 : 1;
    return a.email.localeCompare(b.email);
  });
}

// ---- Billing and allowances on the store screen ----

/** Mirrors the web's limits (bridge-handlers.ts set-price / set-limits). */
export const PRICE_MAX_PHP = 1_000_000;
export const ALLOWANCE_MIN = 1;
export const ALLOWANCE_MAX = 500;

/** The web stores whole pesos for the monthly price. */
export function validateMonthlyPrice(raw: string): FormResult<{ monthlyPricePhp: number }> {
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (trimmed === "" || !Number.isFinite(parsed)) {
    return { ok: false, error: "Enter the monthly amount in pesos." };
  }
  if (!Number.isInteger(parsed)) return { ok: false, error: "Use whole pesos, no centavos." };
  if (parsed < 0 || parsed > PRICE_MAX_PHP) {
    return { ok: false, error: `Use an amount from 0 to ${PRICE_MAX_PHP.toLocaleString("en-PH")}.` };
  }
  return { ok: true, payload: { monthlyPricePhp: parsed } };
}

function allowance(raw: string, label: string): FormResult<number | undefined> {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, payload: undefined };
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < ALLOWANCE_MIN || parsed > ALLOWANCE_MAX) {
    return { ok: false, error: `${label} must be a whole number from ${ALLOWANCE_MIN} to ${ALLOWANCE_MAX}.` };
  }
  return { ok: true, payload: parsed };
}

/** Blank leaves that allowance as it is; at least one must be given. */
export function validateAllowances(values: {
  maxOutlets: string;
  maxStaffPerBranch: string;
}): FormResult<{ maxOutlets?: number; maxStaffPerBranch?: number }> {
  const outlets = allowance(values.maxOutlets, "Branches");
  if (!outlets.ok) return outlets;
  const staff = allowance(values.maxStaffPerBranch, "Staff per branch");
  if (!staff.ok) return staff;
  if (outlets.payload === undefined && staff.payload === undefined) {
    return { ok: false, error: "Enter at least one allowance." };
  }
  const value: { maxOutlets?: number; maxStaffPerBranch?: number } = {};
  if (outlets.payload !== undefined) value.maxOutlets = outlets.payload;
  if (staff.payload !== undefined) value.maxStaffPerBranch = staff.payload;
  return { ok: true, payload: value };
}

/** Blank clears the due day; otherwise a real YYYY-MM-DD date. */
export function validateDueDay(raw: string): FormResult<{ anchorDate: string | null }> {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, payload: { anchorDate: null } };
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match) {
    const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d) {
      return { ok: true, payload: { anchorDate: trimmed } };
    }
  }
  return { ok: false, error: "Use a date like 2027-01-15, or leave it blank." };
}
