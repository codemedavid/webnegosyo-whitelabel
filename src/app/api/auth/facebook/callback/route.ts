import { NextRequest, NextResponse } from 'next/server'
import { exchangeCodeForToken, getLongLivedToken } from '@/lib/facebook-api'
import { createClient } from '@/lib/supabase/server'
import { canManageFacebook } from '@/lib/facebook/management-access'
import {
  CALLBACK_PATH, facebookCookie, facebookRedirectUri, requestOrigin, verifyFacebookState,
} from '@/lib/facebook/oauth-state'

function redirect(url: URL) {
  return NextResponse.redirect(url, {
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  })
}

function invalidSession() {
  return new NextResponse('Invalid or expired Facebook login. Return to Messenger settings and try again.', {
    status: 400, headers: { 'Cache-Control': 'no-store' },
  })
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const state = params.get('state')
  const secret = process.env.FACEBOOK_STATE_SECRET
  if (!state || !secret) return invalidSession()
  const context = verifyFacebookState(state, secret)
  if (!context) return invalidSession()

  const { tenantId, slug, origin, userId, nonce } = context
  const currentOrigin = requestOrigin(request)
  const redirectUri = facebookRedirectUri()
  const code = params.get('code')
  const error = params.get('error')

  // The registered callback has no access to a store host's session. Forward
  // only the OAuth result to the signed host before touching Supabase there.
  if (currentOrigin !== origin) {
    const registered = new URL(redirectUri)
    const canonical = new URL(registered)
    if (canonical.hostname === 'webnegosyo.com') canonical.hostname = 'www.webnegosyo.com'
    if (currentOrigin !== registered.origin && currentOrigin !== canonical.origin) return invalidSession()
    const target = new URL(CALLBACK_PATH, origin)
    target.searchParams.set('state', state)
    if (error) target.searchParams.set('error', error === 'access_denied' ? error : 'failed')
    else if (code) target.searchParams.set('code', code)
    return redirect(target)
  }

  const cookie = facebookCookie(origin)
  if (request.cookies.get(cookie.name)?.value !== nonce) return invalidSession()

  function settings(params: Record<string, string>) {
    const url = new URL(`/${encodeURIComponent(slug)}/admin/settings/messenger`, origin)
    url.search = new URLSearchParams(params).toString()
    const response = redirect(url)
    response.cookies.set({ ...cookie, value: '', maxAge: 0 })
    return response
  }

  if (error || !code) return settings({ facebook_error: error === 'access_denied' ? 'cancelled' : 'failed' })

  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || user.id !== userId) return settings({ facebook_error: 'session' })

    const { data: appUser } = await supabase
      .from('app_users')
      .select('role, tenant_id, is_owner, permissions')
      .eq('user_id', user.id)
      .maybeSingle()
    if (!canManageFacebook(appUser, tenantId)) return settings({ facebook_error: 'forbidden' })

    const shortToken = await exchangeCodeForToken(code, redirectUri)
    const longToken = await getLongLivedToken(shortToken)
    const { data: tempRecord, error: insertError } = await supabase
      .from('facebook_pages')
      .insert({
        tenant_id: tenantId,
        page_id: `temp_${Date.now()}`,
        page_name: 'TEMP_SELECTION',
        page_access_token: 'TEMP',
        user_access_token: longToken.access_token,
        is_active: false,
      })
      .select('id')
      .single()

    if (insertError || !tempRecord?.id) return settings({ facebook_error: 'failed' })
    return settings({ facebook_connect: 'true', temp_id: tempRecord.id })
  } catch {
    return settings({ facebook_error: 'failed' })
  }
}
