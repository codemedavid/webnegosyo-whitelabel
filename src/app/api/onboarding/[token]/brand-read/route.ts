import { after, NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkRateLimit } from '@/lib/distributed-rate-limit'
import { getClientIP } from '@/lib/rate-limit'
import { findOnboardingForToken } from '@/lib/onboarding/access'
import { requestBrandRead } from '@/lib/onboarding/brand-read-run'

/**
 * /api/onboarding/[token]/brand-read — "Reading your brand…".
 *
 *   POST { storeName?, storeType? }   report (and, the first time for this
 *                                     logo, start) the vision read of the
 *                                     uploaded logo (+ photo). Polled.
 *
 * The token is the only credential. The read only ever looks at the images
 * the upload route stored; reads per set-up are capped (`MAX_BRAND_READS`).
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const NO_STORE = { 'Cache-Control': 'no-store' }
const READ_RATE_LIMIT = { limit: 120, windowSec: 600 }

const bodySchema = z.object({
  storeName: z.string().max(60).optional(),
  storeType: z.string().max(20).optional(),
}).strict()

type RouteContext = { params: Promise<{ token: string }> }

function respond(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const ip = getClientIP(request) ?? 'unknown'
  const rate = await checkRateLimit(`onboarding-brand-read:${ip}`, READ_RATE_LIMIT)
  if (!rate.allowed) return respond({ error: 'Too many requests. Please wait a moment.' }, 429)

  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) return respond({ error: 'Unexpected request.' }, 400)

  try {
    const { token } = await context.params
    const admin = createAdminClient()
    const onboarding = await findOnboardingForToken(admin, token)
    if (!onboarding) return respond({ error: 'This set-up link is not valid.' }, 404)
    if (onboarding.status !== 'awaiting_details') return respond({ success: true, brandKit: null })

    const { record, run } = await requestBrandRead(admin, onboarding, parsed.data)
    if (run) after(run)
    return respond({ success: true, brandKit: record })
  } catch (error) {
    console.error('[onboarding/brand-read] request failed', error instanceof Error ? error.message : error)
    return respond({ error: 'Could not read your logo just now.' }, 503)
  }
}
