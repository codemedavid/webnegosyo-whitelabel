import { NextResponse } from 'next/server'
import { z } from 'zod'
import { resolveAssistantAccess } from '@/lib/assistant/access'
import { parseBriefWindowParam } from '@/lib/assistant/brief/windows'
import { loadOperationalBrief } from '@/lib/assistant/brief/load-brief'
import { defineRoute } from '@/platform/http/define-route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

/** The merchant AI Home uses the same store and account switches as Owl chat. */
export const GET = defineRoute({
  auth: {
    kind: 'staff',
    permission: 'assistant',
    branch: 'store-wide',
    access: 'view',
    storeClaim: ({ query }) => query.tenantId,
  },
  rateLimit: { bucket: 'assistant-brief', per: 'user', max: 30, window: '1m', onRedisFailure: 'instance' },
  query: z.object({ tenantId: z.string().uuid(), window: z.string().optional() }),
  onRefusal: ({ code, status, message, retryAfterSec }) => {
    const error = code === 'invalid' ? 'Invalid store identifier.' : message
    const headers = new Headers(NO_STORE)
    if (retryAfterSec !== undefined) headers.set('Retry-After', String(retryAfterSec))
    return NextResponse.json({ error }, { status, headers })
  },
  handler: async ({ tenant, query }) => {
    const access = await resolveAssistantAccess(tenant)
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status, headers: NO_STORE })

    const brief = await loadOperationalBrief({
      store: access.store,
      caller: access.caller,
      flags: access.flags,
      requestedWindow: parseBriefWindowParam(query.window),
    })
    return NextResponse.json({ brief }, { headers: NO_STORE })
  },
})
