/**
 * "Forgot password?" for the merchant app.
 *
 * The app cannot know the store before sign-in, so it asks the web app, which
 * finds the store from the email and sends that store's reset link
 * (`POST /api/admin-auth/password-reset`). The person then sets the new
 * password on the web page the email opens and comes back to sign in.
 *
 * Contract: never throws, always settles within `timeoutMs`.
 */

import { getWebAppUrl } from "./web-app-url";

export const PASSWORD_RESET_TIMEOUT_MS = 10_000;

/** Shown when the server answered but said nothing usable, and on any network failure. */
export const PASSWORD_RESET_FALLBACK_ERROR =
  "We couldn't send the reset email. Check your connection and try again.";

export type PasswordResetOutcome =
  | { ok: true; message: string }
  | { ok: false; error: string };

type FetchLike = (input: string, init: RequestInit) => Promise<Pick<Response, "status" | "json">>;

export interface PasswordResetOptions {
  fetchImpl?: FetchLike;
  baseUrl?: string;
  timeoutMs?: number;
}

/** The same loose check the web uses, so obvious typos never leave the phone. */
export function looksLikeEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());
}

export async function requestPasswordReset(
  email: string,
  { fetchImpl = fetch as FetchLike, baseUrl, timeoutMs = PASSWORD_RESET_TIMEOUT_MS }: PasswordResetOptions = {},
): Promise<PasswordResetOutcome> {
  const trimmed = email.trim();
  if (!looksLikeEmail(trimmed)) return { ok: false, error: "Enter a valid email address." };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${baseUrl ?? getWebAppUrl()}/api/admin-auth/password-reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: trimmed }),
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => null)) as { message?: unknown; error?: unknown } | null;

    if (response.status === 200 && typeof body?.message === "string") {
      return { ok: true, message: body.message };
    }
    if (typeof body?.error === "string" && body.error.trim() !== "") {
      return { ok: false, error: body.error };
    }
    return { ok: false, error: PASSWORD_RESET_FALLBACK_ERROR };
  } catch {
    return { ok: false, error: PASSWORD_RESET_FALLBACK_ERROR };
  } finally {
    clearTimeout(timer);
  }
}
