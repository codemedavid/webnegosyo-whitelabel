/**
 * Texts the WEBSITE sends to a customer's Messenger (the cart from the
 * storefront, the web-checkout order summary) go out with `metadata: "wn"`, so
 * their echoes are skipped as our own and never reach the chat log. The
 * sending route writes ONE bot line here instead, after a successful send, so
 * the merchant app's chat shows it and the chat list moves.
 *
 * Never throws: a logging failure must not fail the send that already
 * happened. Nothing is logged with the PSID.
 */

import 'server-only'
import { writeChatLog } from './chat-log-store'
import { messengerDb } from './service-db'

export const WEB_CART_LINE = '🛒 Sent the cart from the website'
export const WEB_ORDER_LINE = '🧾 Sent the order summary'

export async function logWebSend(input: { tenantId: string; psid: string; body: string; now?: Date }): Promise<void> {
  try {
    const { data, error } = await messengerDb()
      .from('messenger_sessions')
      .select('id')
      .eq('tenant_id', input.tenantId)
      .eq('psid', input.psid)
      .maybeSingle()
    if (error) {
      console.error('[Messenger] web send not logged: session unreadable', { code: error.code })
      return
    }
    // No session = this person never wrote to the Page since sessions began: no chat to log into.
    const sessionId = (data as { id: string } | null)?.id
    if (!sessionId) return
    await writeChatLog({
      tenantId: input.tenantId,
      sessionId,
      lines: [{ direction: 'bot', kind: 'text', body: input.body, mid: null, sentAt: input.now ?? new Date() }],
    })
  } catch (error) {
    console.error('[Messenger] web send not logged', { message: error instanceof Error ? error.message.slice(0, 120) : 'unknown' })
  }
}
