import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { canManageFacebook } from '@/lib/facebook/management-access'
import { buildFacebookDialogUrl } from '@/lib/facebook/oauth-dialog'
import {
  canReturnToStore, facebookCookie, facebookRedirectUri, requestOrigin, signFacebookState, STATE_SECONDS,
} from '@/lib/facebook/oauth-state'

/**
 * GET /api/auth/facebook
 * Initiates Facebook OAuth flow
 * Redirects user to Facebook login with required scopes
 */
export async function GET(request: NextRequest) {
  const appId = process.env.FACEBOOK_APP_ID

  if (!appId) {
    return NextResponse.json(
      {
        error: 'Facebook OAuth not configured',
        message: 'FACEBOOK_APP_ID environment variable is missing. Please configure it in your .env.local file.'
      },
      { status: 500 }
    )
  }

  // Get tenant_id from query params (should be passed from admin UI)
  const searchParams = request.nextUrl.searchParams
  const tenantId = searchParams.get('tenant_id')

  if (!tenantId) {
    return NextResponse.json(
      { error: 'tenant_id is required' },
      { status: 400 }
    )
  }

  // Verify user is admin of this tenant
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Check if user is admin of this tenant
  const { data: appUser } = await supabase
    .from('app_users')
    .select('role, tenant_id, is_owner, permissions')
    .eq('user_id', user.id)
    .maybeSingle()

  if (!canManageFacebook(appUser, tenantId)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  // Generate tamper-proof CSRF state token with HMAC-SHA256 signature
  const stateSecret = process.env.FACEBOOK_STATE_SECRET
  if (!stateSecret) {
    return NextResponse.json(
      {
        error: 'Facebook OAuth not configured',
        message: 'FACEBOOK_STATE_SECRET environment variable is missing. Please configure it in your .env.local file.',
      },
      { status: 500 }
    )
  }

  const { data: tenant } = await supabase
    .from('tenants')
    .select('slug, domain')
    .eq('id', tenantId)
    .single()

  const origin = requestOrigin(request)
  if (!tenant || !canReturnToStore(origin, tenant)) {
    return NextResponse.json({ error: 'Invalid store domain' }, { status: 403 })
  }

  const { state, nonce } = signFacebookState({ tenantId, slug: tenant.slug, userId: user.id, origin }, stateSecret)
  const authUrl = buildFacebookDialogUrl({
    appId,
    redirectUri: facebookRedirectUri(),
    state,
    configId: process.env.FACEBOOK_LOGIN_CONFIG_ID,
  })

  const response = NextResponse.redirect(authUrl)
  response.headers.set('Cache-Control', 'no-store')
  response.cookies.set({ ...facebookCookie(origin), value: nonce, maxAge: STATE_SECONDS })
  return response
}
