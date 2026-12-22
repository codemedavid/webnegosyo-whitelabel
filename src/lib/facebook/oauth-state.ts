import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { getRootDomain, isPlatformHost, isStorePlatformHost, normalizeDomain } from '@/lib/tenant-host'

export const CALLBACK_PATH = '/api/auth/facebook/callback'
export const STATE_SECONDS = 10 * 60

/** Facebook must see the same registered URI at login and code exchange, on every store. */
export function facebookRedirectUri(): string {
  const configured = process.env.FACEBOOK_REDIRECT_URI?.trim()
  if (configured) return configured
  const base = process.env.NEXT_PUBLIC_APP_URL || `https://${getRootDomain() || 'webnegosyo.com'}`
  return new URL(CALLBACK_PATH, base).href
}

export function requestOrigin(request: NextRequest): string {
  const host = request.headers.get('host') || request.nextUrl.host
  const local = /^(?:[a-z0-9-]+\.)?localhost(?::\d+)?$/i.test(host)
  return `${local ? request.nextUrl.protocol : 'https:'}//${host.toLowerCase()}`
}

/** Only sign destinations served by this store or the platform's path-based admin. */
export function canReturnToStore(origin: string, tenant: { slug: string; domain: string | null }): boolean {
  const url = URL.parse(origin)
  if (!url || url.origin !== origin) return false
  const host = url.hostname
  const root = getRootDomain()
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return process.env.NODE_ENV !== 'production' && (host === 'localhost' || host === tenant.slug + '.localhost')
  }
  if (url.protocol !== 'https:' || url.port) return false
  if (origin === new URL(facebookRedirectUri()).origin) return true
  if (isPlatformHost(host, root)) return isStorePlatformHost(host, tenant.slug, root)
  const domain = normalizeDomain(tenant.domain)
  return !!domain && normalizeDomain(host) === domain
}

interface OAuthState {
  tenantId: string
  slug: string
  userId: string
  origin: string
  nonce: string
  timestamp: number
}

function signature(payload: string, secret: string) {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export function signFacebookState(context: Omit<OAuthState, 'nonce' | 'timestamp'>, secret: string) {
  const nonce = randomBytes(24).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ ...context, nonce, timestamp: Date.now() })).toString('base64url')
  return { state: `${payload}.${signature(payload, secret)}`, nonce }
}

export function verifyFacebookState(state: string, secret: string): OAuthState | null {
  const [payload, mac, extra] = state.split('.')
  if (!payload || !mac || extra !== undefined) return null
  const expected = Buffer.from(signature(payload, secret))
  const received = Buffer.from(mac)
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null

  const data: OAuthState = JSON.parse(Buffer.from(payload, 'base64url').toString())
  const age = Date.now() - data.timestamp
  if (!data.tenantId || !data.slug || !data.userId || !data.origin || !data.nonce ||
      !Number.isFinite(age) || age < 0 || age > STATE_SECONDS * 1000) return null
  return data
}

export function facebookCookie(origin: string) {
  const secure = origin.startsWith('https:')
  return {
    name: secure ? '__Host-facebook-oauth' : 'facebook-oauth',
    secure, httpOnly: true, sameSite: 'lax' as const, path: '/',
  }
}
