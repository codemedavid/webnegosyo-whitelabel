import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { toBusinessDayKey } from '@/lib/inventory/business-day'
import { runReminderTick } from '@/lib/billing/reminders-server'

/**
 * Vercel cron, daily 09:00 Manila: subscription reminders (7 and 3 days
 * before, the due day, 3 and 7 days late) by email and push to owners.
 *
 * Off unless BILLING_REMINDERS_ENABLED=true: nothing reaches a store until the
 * owner has confirmed plans and switched this on. Each (store, bill, step,
 * channel) is claimed once in subscription_notices, so a re-run sends nothing.
 */
export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  const received = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  if (!secret || received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (process.env.BILLING_REMINDERS_ENABLED !== 'true') {
    return NextResponse.json({ success: true, skipped: 'BILLING_REMINDERS_ENABLED is not true' })
  }

  try {
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.webnegosyo.com'
    const result = await runReminderTick(createAdminClient({ timeoutMs: 8000 }), toBusinessDayKey(new Date().toISOString()), siteUrl)
    console.info('[billing/reminders] tick', result)
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    console.error('[billing/reminders] tick failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Reminders are unavailable.' }, { status: 503 })
  }
}
