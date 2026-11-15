/**
 * `messenger_sessions`: one row per store + customer (PSID).
 *
 * Service role only (customers' PSIDs and carts). The webhook stamps
 * `last_inbound_at` on everything the customer does — that is Meta's 24h
 * window — and a staff reply sets `bot_paused_until`.
 */

import 'server-only'
import { messengerDb } from './service-db'
import { maskPsid } from './send'

export interface MessengerSession {
  id: string
  botPausedUntil: Date | null
  /** The customer's Messenger first name as fetched (raw: clean it with `greetingName` before use). */
  firstName: string | null
  /** When the profile was last asked for (successfully or not); null = never. */
  profileFetchedAt: Date | null
}

interface SessionRow {
  id: string
  bot_paused_until: string | null
  first_name?: string | null
  profile_fetched_at?: string | null
}

function toSession(row: SessionRow): MessengerSession {
  return {
    id: row.id,
    botPausedUntil: row.bot_paused_until ? new Date(row.bot_paused_until) : null,
    firstName: row.first_name ?? null,
    profileFetchedAt: row.profile_fetched_at ? new Date(row.profile_fetched_at) : null,
  }
}

/**
 * Upsert the session and return it, or null when it can't be written (the
 * reply still goes out, just without a signed link).
 *
 * Until release 2 drops the old `UNIQUE(psid)`, a PSID already held by another
 * store's row is refused (23505) — PSIDs are page-scoped, so that only happens
 * when one Page moved between stores.
 */
export async function touchSession(input: {
  tenantId: string
  pageId: string
  psid: string
  now: Date
  /**
   * When the customer did something (opens Meta's 24h window): Meta's event
   * time. Null for staff echoes. A late event (a webhook retried minutes
   * later) only ever moves the window forward.
   */
  inboundAt: Date | null
}): Promise<MessengerSession | null> {
  const nowIso = input.now.toISOString()
  const inboundAt = input.inboundAt
  const isFresh = inboundAt !== null && input.now.getTime() - inboundAt.getTime() <= LATE_EVENT_MS
  const { data, error } = await messengerDb()
    .from('messenger_sessions')
    .upsert(
      {
        tenant_id: input.tenantId,
        psid: input.psid,
        page_id: input.pageId,
        updated_at: nowIso,
        ...(inboundAt && isFresh ? { last_inbound_at: inboundAt.toISOString() } : {}),
      } as never,
      { onConflict: 'tenant_id,psid' },
    )
    // `*`: the profile columns (20261111224021) are read when present, and a
    // database without them still answers.
    .select('*')
    .single()

  if (error && PRE_MIGRATION_CODES.has(error.code ?? '')) return touchLegacySession(input)
  if (error || !data) {
    console.error('[Messenger] session not written', { psid: maskPsid(input.psid), code: error?.code, message: error?.message })
    return null
  }
  const session = toSession(data as SessionRow)
  if (inboundAt && !isFresh) await moveInboundForward(session.id, inboundAt)
  return session
}

/** An event older than this is written forward-only (a separate conditional update). */
const LATE_EVENT_MS = 2 * 60 * 1000

async function moveInboundForward(sessionId: string, inboundAt: Date): Promise<void> {
  const iso = inboundAt.toISOString()
  const { error } = await messengerDb()
    .from('messenger_sessions')
    .update({ last_inbound_at: iso } as never)
    .eq('id', sessionId)
    .or(`last_inbound_at.is.null,last_inbound_at.lt."${iso}"`)
  if (error) console.error('[Messenger] late event time not written', { code: error.code })
}

/** Undefined column / no (tenant_id, psid) unique index: 20261110000421 is not applied yet. */
const PRE_MIGRATION_CODES = new Set(['42703', '42P10', 'PGRST204'])

/**
 * The pre-2026-11-10 session write (keyed on psid alone). Keeps link tokens
 * working on a database without the new columns, so deploying the code
 * before the migration never drops customers' Messenger links.
 */
async function touchLegacySession(input: { tenantId: string; psid: string; now: Date }): Promise<MessengerSession | null> {
  const { data, error } = await messengerDb()
    .from('messenger_sessions')
    .upsert({ psid: input.psid, tenant_id: input.tenantId, state: 'menu', updated_at: input.now.toISOString() }, { onConflict: 'psid' })
    .select('id, tenant_id')
    .single()
  const row = data as { id: string; tenant_id: string } | null
  if (error || !row || row.tenant_id !== input.tenantId) {
    console.error('[Messenger] legacy session not written', { psid: maskPsid(input.psid), code: error?.code })
    return null
  }
  return { id: row.id, botPausedUntil: null, firstName: null, profileFetchedAt: null }
}

/** Pause (or, with `until = null`, resume) the bot for one customer. Asserts the row changed. */
export async function setBotPause(sessionId: string, until: Date | null): Promise<boolean> {
  const { data, error } = await messengerDb()
    .from('messenger_sessions')
    .update({ bot_paused_until: until ? until.toISOString() : null } as never)
    .eq('id', sessionId)
    .select('id')
  if (error || !data || data.length !== 1) {
    console.error('[Messenger] bot pause not stored', { code: error?.code, message: error?.message })
    return false
  }
  return true
}

/** Session id → its store + PSID, for a signed link token. */
export async function readSessionOwner(sessionId: string): Promise<{ tenantId: string; psid: string } | null> {
  const { data, error } = await messengerDb()
    .from('messenger_sessions')
    .select('tenant_id, psid')
    .eq('id', sessionId)
    .maybeSingle()
  if (error || !data) return null
  const row = data as { tenant_id: string; psid: string }
  return { tenantId: row.tenant_id, psid: row.psid }
}
