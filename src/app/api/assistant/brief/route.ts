import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { checkRateLimit } from '@/lib/distributed-rate-limit'
import { resolveAssistantAccess } from '@/lib/assistant/access'
import { parseBriefWindowParam } from '@/lib/assistant/brief/windows'
import { loadOperationalBrief } from '@/lib/assistant/brief/load-brief'
import { withRequestBearer } from '@/lib/supabase/bearer-session'

/**
 * GET /api/assistant/brief?tenantId=<uuid>&window=auto|pre_open|mid_service|slow_afternoon|day_close|weekly_growth
 *
 * Returns the deterministic Operational Brief for the AI Command View across
 * both web admin (cookie session) and mobile merchant app (Bearer token).
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const BRIEF_RATE_LIMIT = { limit: 30, windowSec: 60 } as const

function reply(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } })
}

export function GET(request: NextRequest): Promise<NextResponse> {
  return withRequestBearer(request, () => handleGet(request))
}

async function handleGet(request: NextRequest): Promise<NextResponse> {
  const tenantId = request.nextUrl.searchParams.get('tenantId') ?? ''
  if (!z.string().uuid().safeParse(tenantId).success) {
    return reply(400, { error: 'Invalid store identifier.' })
  }

  const access = await resolveAssistantAccess(tenantId)
  if (!access.ok) return reply(access.status, { error: access.error })
  const { caller, store, flags } = access

  const burst = await checkRateLimit(`assistant-brief:${caller.userId}`, {
    ...BRIEF_RATE_LIMIT,
    onRedisFailure: 'instance',
  })
  if (!burst.allowed) {
    return reply(429, { error: 'Refreshing too quickly — give it a moment.' }, { 'Retry-After': String(burst.retryAfterSec) })
  }

  const requestedWindow = parseBriefWindowParam(request.nextUrl.searchParams.get('window'))
  const brief = await loadOperationalBrief({
    store: { id: store.id, name: store.name },
    caller,
    flags,
    requestedWindow,
  })

  return reply(200, { brief })
}
