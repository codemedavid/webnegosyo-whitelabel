/**
 * Side effects of `staff-alert.ts`: mark the chat **Needs a reply** and push
 * the store's devices (at most once per chat per 10 minutes), or, for a plain
 * message, push once per quiet period (claimed in the database, so it holds
 * across instances and resets when someone reads the chat). Never throws:
 * a missed push or mark must not cost the customer their reply.
 */

import 'server-only'
import { describePushFailures, sendExpoPushMessages } from '@/lib/push/expo-delivery'
import { joinDeviceAccounts, type AccountRow, type DeviceTokenRow } from '@/lib/push/merchant-notification-push'
import { pruneStaleTokens } from '@/lib/push/push-route-helpers'
import { createOnceClaims, type OnceClaims } from './dedupe'
import { messengerDb } from './service-db'
import { alertName, buildChatAlertMessages, CHAT_ALERT_GAP_SECONDS, marksNeedsReply, type StaffAlertReason } from './staff-alert'

const LOG = '[Messenger] staff alert'

/** At most one push per chat per gap. Fails OPEN in Redis (a rare double push beats a customer nobody sees); the instance still holds it. */
let alertSlots: OnceClaims | null = null
const slots = (): OnceClaims => (alertSlots ??= createOnceClaims('alert', CHAT_ALERT_GAP_SECONDS))

async function markNeedsReply(sessionId: string, now: Date): Promise<void> {
  const { error } = await messengerDb()
    .from('messenger_sessions')
    .update({ needs_reply_since: now.toISOString() })
    .eq('id', sessionId)
    .is('needs_reply_since', null)
  if (error) console.error(`${LOG}: not marked`, { code: error.code })
}

/**
 * A person answered (Page Inbox, the app, a chat-order summary): the chat no
 * longer waits, and the team has read it (the app's unread badge drops).
 */
export async function clearNeedsReply(sessionId: string): Promise<void> {
  try {
    const { error } = await messengerDb()
      .from('messenger_sessions')
      .update({ needs_reply_since: null, staff_read_at: new Date().toISOString() })
      .eq('id', sessionId)
    if (error) console.error(`${LOG}: not cleared`, { code: error.code })
  } catch (error) {
    console.error(`${LOG}: not cleared`, error instanceof Error ? error.message : error)
  }
}

async function pushChatAlert(input: { tenantId: string; sessionId: string; reason: StaffAlertReason; firstName: string | null; text: string }): Promise<void> {
  const admin = messengerDb()
  const [tokens, accounts] = await Promise.all([
    admin.from('platform_device_tokens').select('token, user_id, tenant_id').eq('tenant_id', input.tenantId),
    admin.from('app_users').select('user_id, tenant_id, role, is_owner, permissions, outlet_id')
      .eq('tenant_id', input.tenantId).in('role', ['admin', 'superadmin']),
  ])
  if (tokens.error || accounts.error) {
    console.error(`${LOG}: recipients not readable`, { code: tokens.error?.code ?? accounts.error?.code })
    return
  }
  const devices = joinDeviceAccounts((tokens.data ?? []) as DeviceTokenRow[], (accounts.data ?? []) as AccountRow[])
  const messages = buildChatAlertMessages({
    tenantId: input.tenantId, sessionId: input.sessionId, reason: input.reason,
    customerName: alertName(input.firstName, null), text: input.text, devices,
  })
  if (messages.length === 0) return

  const { failures, failedChunks } = await sendExpoPushMessages(messages)
  const refusals = describePushFailures(failures)
  if (refusals) console.error(`${LOG}: ticket refusals ${refusals}`)
  if (failedChunks > 0) console.error(`${LOG}: ${failedChunks} chunk(s) never reached Expo`)
  await pruneStaleTokens(admin, failures, LOG)
}

export async function alertStaff(input: {
  tenantId: string
  sessionId: string
  reason: StaffAlertReason
  firstName: string | null
  text: string
  now: Date
}): Promise<void> {
  try {
    if (!marksNeedsReply(input.reason)) {
      await notifyCustomerMessage(input)
      return
    }
    await markNeedsReply(input.sessionId, input.now)
    if (!(await slots().claim(input.sessionId))) return
    await pushChatAlert(input)
  } catch (error) {
    console.error(`${LOG}: failed`, error instanceof Error ? error.message : error)
  }
}

/**
 * "Ana sent a message": one push, then quiet for this chat until someone reads
 * it (the app or a reply) or the gap passes. The claim is one conditional
 * UPDATE (`messenger_claim_message_alert`), so two instances never both push.
 * A claim that can't be taken (database down) sends nothing: a missed buzz
 * beats a phone that buzzes on every line.
 */
export async function notifyCustomerMessage(input: { tenantId: string; sessionId: string; firstName: string | null; text: string }): Promise<void> {
  try {
    const { data, error } = await messengerDb().rpc('messenger_claim_message_alert', {
      p_session_id: input.sessionId, p_gap_seconds: CHAT_ALERT_GAP_SECONDS,
    })
    if (error) {
      console.error(`${LOG}: message claim failed`, { code: error.code })
      return
    }
    if (data !== true) return
    await pushChatAlert({ ...input, reason: 'message' })
  } catch (error) {
    console.error(`${LOG}: message push failed`, error instanceof Error ? error.message : error)
  }
}
