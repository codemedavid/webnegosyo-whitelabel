/**
 * What `/<slug>/login/confirm` does with the query string Supabase's reset
 * email lands on. Pure: the route supplies the parsed params and the verifier.
 */

export type ConfirmParams =
  | { kind: 'token'; tokenHash: string }
  /** Supabase said the link is bad before it reached us (expired, already used). */
  | { kind: 'supabase-error'; code: string }
  | { kind: 'nothing' }

/** A token hash is opaque hex/base64url; anything else is not worth sending to GoTrue. */
const TOKEN_HASH_SHAPE = /^[A-Za-z0-9_-]{16,256}$/

export function readConfirmParams(search: URLSearchParams): ConfirmParams {
  const errorCode = search.get('error_code') ?? search.get('error')
  if (errorCode) return { kind: 'supabase-error', code: errorCode.slice(0, 64) }

  const type = search.get('type')
  const tokenHash = search.get('token_hash')
  if (type === 'recovery' && tokenHash && TOKEN_HASH_SHAPE.test(tokenHash)) {
    return { kind: 'token', tokenHash }
  }
  return { kind: 'nothing' }
}

/** Only an `admin` of this exact store may set a password from this store's link. */
export function isStoreAccountOf(
  appUser: { role?: string | null; tenant_id?: string | null } | null | undefined,
  tenantId: string,
): boolean {
  return appUser?.role === 'admin' && appUser.tenant_id === tenantId
}

/** Why the forgot-password page is being shown again, as a query value it understands. */
export type ResetLinkProblem = 'expired' | 'wrong-store'

export function resetLinkProblemMessage(problem: string | undefined | null): string | null {
  switch (problem) {
    case 'expired':
      return 'That reset link has expired or was already used. Ask for a new one below.'
    case 'wrong-store':
      return 'That reset link is for an account in a different store. Use the login page of your own store.'
    default:
      return null
  }
}
