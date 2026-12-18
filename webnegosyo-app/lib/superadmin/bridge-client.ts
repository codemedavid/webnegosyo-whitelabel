/**
 * The super admin console's one door to the web app's server actions.
 *
 * Reads of plain rows still go straight to Supabase under the superadmin's own
 * grant. Everything that changes a client's money or standing, needs a server
 * secret, or is a report the web computes, goes through
 * `POST /api/superadmin/<action>` with the signed-in user's own token. The web
 * re-checks the role and runs the same action its console runs, so the app and
 * the web cannot disagree about what a pause or a payment does, and each change
 * lands in the change history.
 *
 * Contract: never throws, always settles (same deadline reasoning as
 * authorized-post.ts). A 401 gets one retry with a refreshed token.
 */

import { getWebAppUrl } from "../web-app-url";
import { getAccessTokenBounded, refreshAccessTokenBounded } from "../authorized-post";

/** Reports scan every store; give them longer than a counter write gets. */
export const BRIDGE_TIMEOUT_MS = 20_000;

export type BridgeResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status: number | null };

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface BridgeDeps {
  fetch?: FetchLike;
  getToken?: (timeoutMs: number) => Promise<string | null>;
  refreshToken?: (timeoutMs: number) => Promise<string | null>;
  baseUrl?: string;
  timeoutMs?: number;
}

const NO_ANSWER = "Could not reach the server. Check your connection and try again.";
const SIGNED_OUT = "Your session ended. Sign in again.";

/** A message a person can act on, from whatever the server answered. */
export function bridgeErrorMessage(status: number | null, body: unknown): string {
  const serverMessage =
    body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
      ? ((body as { error: string }).error)
      : null;
  if (status === 401) return SIGNED_OUT;
  if (status === 403) return "This account is not allowed to do that.";
  if (status === 404 || status === 501) return "This needs a newer version of the web app.";
  if (serverMessage && status !== null && status < 500) return serverMessage;
  if (status === null) return NO_ANSWER;
  return "Something went wrong on the server. Try again.";
}

async function postOnce(
  url: string,
  token: string,
  payload: unknown,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<{ status: number | null; body: unknown }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("timeout"));
    }, timeoutMs);
  });
  try {
    const response = await Promise.race([
      fetchImpl(url, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload ?? {}),
      }),
      expiry,
    ]);
    let body: unknown = null;
    try {
      body = await Promise.race([response.json(), expiry]);
    } catch {
      body = null;
    }
    return { status: typeof response.status === "number" ? response.status : null, body };
  } catch {
    return { status: null, body: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function callBridge<T>(
  action: string,
  payload: Record<string, unknown> = {},
  deps: BridgeDeps = {},
): Promise<BridgeResult<T>> {
  const fetchImpl: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = deps.timeoutMs ?? BRIDGE_TIMEOUT_MS;
  const getToken = deps.getToken ?? getAccessTokenBounded;
  const refreshToken = deps.refreshToken ?? refreshAccessTokenBounded;
  const url = `${deps.baseUrl ?? getWebAppUrl()}/api/superadmin/${encodeURIComponent(action)}`;

  let token = await getToken(timeoutMs);
  if (!token) return { ok: false, error: SIGNED_OUT, status: 401 };

  let answer = await postOnce(url, token, payload, fetchImpl, timeoutMs);
  if (answer.status === 401) {
    token = await refreshToken(timeoutMs);
    if (!token) return { ok: false, error: SIGNED_OUT, status: 401 };
    answer = await postOnce(url, token, payload, fetchImpl, timeoutMs);
  }

  const body = answer.body as { success?: unknown; data?: unknown } | null;
  if (answer.status !== null && answer.status >= 200 && answer.status < 300 && body?.success === true) {
    return { ok: true, data: body.data as T };
  }
  return { ok: false, error: bridgeErrorMessage(answer.status, body), status: answer.status };
}
