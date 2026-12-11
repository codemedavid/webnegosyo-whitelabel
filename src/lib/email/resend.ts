/**
 * Transactional email over Resend's HTTPS API (no SDK: one POST).
 *
 * Fails CLOSED and quiet: with no `RESEND_API_KEY` or `BILLING_EMAIL_FROM`
 * the send is `skipped`, never thrown, so a missing key can't break the cron
 * that calls it. Callers record the outcome.
 */

export interface EmailMessage {
  to: string
  subject: string
  text: string
  html: string
}

export type EmailOutcome = { status: 'sent'; id: string | null } | { status: 'skipped'; reason: string } | { status: 'failed'; error: string }

type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export function emailConfig(env: NodeJS.ProcessEnv = process.env): { apiKey: string; from: string; replyTo: string | null } | null {
  const apiKey = env.RESEND_API_KEY?.trim()
  const from = env.BILLING_EMAIL_FROM?.trim()
  if (!apiKey || !from) return null
  return { apiKey, from, replyTo: env.BILLING_EMAIL_REPLY_TO?.trim() || null }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function sendEmail(
  message: EmailMessage,
  options: { fetchImpl?: FetchLike; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}
): Promise<EmailOutcome> {
  const config = emailConfig(options.env)
  if (!config) return { status: 'skipped', reason: 'email not configured' }
  if (!EMAIL_PATTERN.test(message.to)) return { status: 'skipped', reason: 'no valid address' }

  const fetchImpl = options.fetchImpl ?? (fetch as FetchLike)
  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: config.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(config.replyTo ? { reply_to: config.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    })
    const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string }
    if (!response.ok) return { status: 'failed', error: `${response.status} ${body.message ?? ''}`.trim() }
    return { status: 'sent', id: body.id ?? null }
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}
