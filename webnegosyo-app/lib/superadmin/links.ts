/**
 * Sign-up links and set-up links for the super admin console. Pure.
 *
 * The web makes the links (src/app/actions/onboarding-invites.ts and
 * src/app/actions/checkout-leads.ts) and re-checks every field; this module
 * only offers the same choices, catches the same mistakes before a round
 * trip, and words the message staff send. The app cannot import web code, so
 * the lists below mirror the web's and the tests pin them.
 *
 * A link's code is shown once (only its hash is stored). Nothing here logs or
 * keeps one.
 */

import { colors } from "../../theme/colors";
import type { Tone } from "../superadmin-ui";
import { getWebAppUrl } from "../web-app-url";

// ---- Plans ----

/** Mirrors CHECKOUT_PAYMENT_TERMS in src/lib/checkout-leads/payment-terms.ts. */
export const PAYMENT_TERMS = [
  "downpayment_50",
  "full_payment",
  "monthly_subscription",
  "six_month_full",
  "six_month_downpayment",
  "six_month_installment",
] as const;

export type PaymentTerm = (typeof PAYMENT_TERMS)[number];

/** The web's sign-up link and paid customer forms start on the monthly plan. */
export const DEFAULT_PAYMENT_TERM: PaymentTerm = "monthly_subscription";

/** Short chip labels; the web's long labels carry prices that belong on the lead. */
const PAYMENT_TERM_LABELS: Record<PaymentTerm, string> = {
  downpayment_50: "50% downpayment",
  full_payment: "Full payment",
  monthly_subscription: "Monthly plan",
  six_month_full: "6 months, paid in full",
  six_month_downpayment: "6 months, downpayment",
  six_month_installment: "6 months, paid monthly",
};

export function isPaymentTerm(value: string): value is PaymentTerm {
  return (PAYMENT_TERMS as readonly string[]).includes(value);
}

/** A stored term as words. An unknown term shows raw; a missing one shows nothing. */
export function paymentTermLabel(term: string | null | undefined): string {
  if (!term) return "";
  return isPaymentTerm(term) ? PAYMENT_TERM_LABELS[term] : term;
}

export const PAYMENT_TERM_OPTIONS: readonly { key: PaymentTerm; label: string }[] =
  PAYMENT_TERMS.map((key) => ({ key, label: PAYMENT_TERM_LABELS[key] }));

// ---- Expiry ----

/** Mirrors INVITE_EXPIRY_DAYS in src/lib/onboarding/invites/status.ts. */
export const INVITE_EXPIRY_DAYS = [7, 14, 30, 90] as const;
export type InviteExpiryDays = (typeof INVITE_EXPIRY_DAYS)[number];
export const DEFAULT_INVITE_EXPIRY_DAYS: InviteExpiryDays = 30;

/** Chips need string keys. */
export type ExpiryKey = "7" | "14" | "30" | "90";

export const EXPIRY_OPTIONS: readonly { key: ExpiryKey; label: string }[] =
  INVITE_EXPIRY_DAYS.map((days) => ({ key: String(days) as ExpiryKey, label: `${days} days` }));

/** How long a paid customer's set-up link works (ONBOARDING_LINK_TTL_DAYS on the web). */
export const SETUP_LINK_TTL_DAYS = 14;

// ---- Links and messages ----

/** The web answers a path (`/join/...`, `/onboarding/<token>`); staff send the whole address. */
export function fullLink(path: string, baseUrl: string = getWebAppUrl()): string {
  const base = baseUrl.replace(/\/+$/, "");
  const trimmed = path.trim();
  return `${base}${trimmed.startsWith("/") ? trimmed : `/${trimmed}`}`;
}

/** signup: anyone with the link signs up on the plan staff picked. setup: a paid customer's own store set-up. */
export type LinkKind = "signup" | "setup";

function firstName(name: string | null | undefined): string {
  return (name ?? "").trim().split(/\s+/)[0] ?? "";
}

/** The message staff paste into Messenger or a text with a fresh link. Plain English, no emoji. */
export function shareMessage(kind: LinkKind, link: string, name?: string | null): string {
  const first = firstName(name);
  const greeting = first ? `Hi ${first}!` : "Hi!";
  if (kind === "setup") {
    return [
      `${greeting} Thank you, your payment is confirmed.`,
      "Here is your SmartMenu set-up link:",
      link,
      "It takes about 5 minutes: upload your logo and a photo of your menu, and we will build your store for you. You can go live right after.",
      `The link works for ${SETUP_LINK_TTL_DAYS} days. Please keep it private, it is the key to your store.`,
    ].join("\n\n");
  }
  return [
    `${greeting} Thank you for choosing SmartMenu.`,
    "Here is your sign-up link. Open it, type in your details, and we will build your store with you:",
    link,
    "It takes about 5 minutes: upload your logo and a photo of your menu, and we will set up your menu and colors. You can go live right after.",
    "This link works once and is just for you. Please do not share it.",
  ].join("\n\n");
}

// ---- Sign-up link list ----

/** One row of `invites-list` (OnboardingInvite on the web). */
export interface InviteRow {
  id: string;
  label: string;
  paymentTerm: string;
  notes: string | null;
  expiresAt: string;
  claimedAt: string | null;
  revokedAt: string | null;
  checkoutLeadId: string | null;
  createdAt: string;
}

export type InviteStatus = "active" | "used" | "revoked" | "expired";

/** Same rule as the web: used wins, then turned off, then the date. */
export function inviteStatus(invite: Pick<InviteRow, "claimedAt" | "revokedAt" | "expiresAt">, nowMs: number): InviteStatus {
  if (invite.claimedAt) return "used";
  if (invite.revokedAt) return "revoked";
  return Date.parse(invite.expiresAt) <= nowMs ? "expired" : "active";
}

export const INVITE_STATUS_LABELS: Record<InviteStatus, string> = {
  active: "Not used yet",
  used: "Used",
  revoked: "Turned off",
  expired: "Expired",
};

export const INVITE_STATUS_TONES: Record<InviteStatus, Tone> = {
  active: { bg: colors.successLight, text: colors.success },
  used: { bg: colors.infoLight, text: colors.info },
  revoked: { bg: colors.dangerLight, text: colors.danger },
  expired: { bg: colors.warningLight, text: colors.warning },
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Jan 2027" in the device's zone; empty for a date it cannot read. */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** The line under a link's label: where it stands and the date that matters. */
export function inviteStatusLine(invite: InviteRow, nowMs: number): string {
  const status = inviteStatus(invite, nowMs);
  switch (status) {
    case "active":
      return `Not used yet, expires ${shortDate(invite.expiresAt)}`;
    case "used":
      return invite.claimedAt ? `Used ${shortDate(invite.claimedAt)}` : "Used";
    case "revoked":
      return invite.revokedAt ? `Turned off ${shortDate(invite.revokedAt)}` : "Turned off";
    case "expired":
      return `Expired ${shortDate(invite.expiresAt)}`;
  }
}

/** Only a link nobody has used, that still works, can be turned off. */
export function canRevokeInvite(invite: InviteRow, nowMs: number): boolean {
  return inviteStatus(invite, nowMs) === "active";
}

// ---- Leads ----

/** Mirrors canSendSetupLink (src/lib/onboarding/invite.ts): only paid leads get a set-up link. */
export function canSendSetupLink(status: string | null | undefined): boolean {
  return status === "paid" || status === "live";
}

// ---- Forms ----

export type FormResult<T> = { ok: true; payload: T } | { ok: false; error: string };

export interface SignupLinkFormValues {
  label: string;
  paymentTerm: string;
  expiry: string;
  notes: string;
}

/** What `invite-create` takes (createInviteSchema on the web, which is strict). */
export interface SignupLinkPayload {
  label: string;
  payment_term: PaymentTerm;
  expires_in_days: InviteExpiryDays;
  notes?: string;
}

const NOTES_MAX = 1000;

export function validateSignupLinkForm(values: SignupLinkFormValues): FormResult<SignupLinkPayload> {
  const label = values.label.trim();
  if (label.length < 2) return { ok: false, error: "Name the link, for example who it is for." };
  if (label.length > 120) return { ok: false, error: "Keep the name under 120 characters." };
  if (!isPaymentTerm(values.paymentTerm)) return { ok: false, error: "Pick a plan." };
  const days = Number(values.expiry);
  if (!(INVITE_EXPIRY_DAYS as readonly number[]).includes(days)) {
    return { ok: false, error: "Pick when the link expires." };
  }
  const notes = values.notes.trim();
  if (notes.length > NOTES_MAX) return { ok: false, error: "Keep the notes under 1000 characters." };
  const payload: SignupLinkPayload = {
    label,
    payment_term: values.paymentTerm,
    expires_in_days: days as InviteExpiryDays,
  };
  if (notes) payload.notes = notes;
  return { ok: true, payload };
}

export interface PaidCustomerFormValues {
  name: string;
  businessName: string;
  email: string;
  phone: string;
  paymentTerm: string;
  notes: string;
}

/** What `invite-paid-customer` takes (invitePaidCustomerSchema on the web, which is strict). */
export interface PaidCustomerPayload {
  name: string;
  business_name: string;
  email: string;
  phone: string;
  payment_term: PaymentTerm;
  notes?: string;
}

/** Close enough to zod's email check that the server rarely disagrees. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

export function validatePaidCustomerForm(values: PaidCustomerFormValues): FormResult<PaidCustomerPayload> {
  const name = values.name.trim();
  if (name.length < 2) return { ok: false, error: "Enter the owner's name." };
  if (name.length > 120) return { ok: false, error: "Keep the owner's name under 120 characters." };
  const businessName = values.businessName.trim();
  if (businessName.length < 2) return { ok: false, error: "Enter the business name." };
  if (businessName.length > 120) return { ok: false, error: "Keep the business name under 120 characters." };
  const email = values.email.trim().toLowerCase();
  if (!isEmail(email)) return { ok: false, error: "Enter a valid email. It becomes their login." };
  const phone = values.phone.trim();
  if (phone.length < 7) return { ok: false, error: "Enter a phone number." };
  if (phone.length > 30) return { ok: false, error: "Keep the phone number under 30 characters." };
  if (!isPaymentTerm(values.paymentTerm)) return { ok: false, error: "Pick a plan." };
  const notes = values.notes.trim();
  if (notes.length > NOTES_MAX) return { ok: false, error: "Keep the notes under 1000 characters." };
  const payload: PaidCustomerPayload = {
    name,
    business_name: businessName,
    email,
    phone,
    payment_term: values.paymentTerm,
  };
  if (notes) payload.notes = notes;
  return { ok: true, payload };
}
