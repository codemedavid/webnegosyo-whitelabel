'use client'

import type { PendingMarketingLead } from '@/lib/meta-marketing'

type MetaEventParameters = Record<string, string | number | boolean>

type FbqFunction = {
  (...args: unknown[]): void
  callMethod?: (...args: unknown[]) => void
  queue?: unknown[]
  loaded?: boolean
  version?: string
  push?: (...args: unknown[]) => void
}

declare global {
  interface Window {
    fbq?: FbqFunction
    _fbq?: FbqFunction
    __metaPixelInitialized?: boolean
  }
}

const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim()
const FBC_COOKIE_NAME = '_fbc'
const PENDING_LEAD_STORAGE_KEY = 'marketing_meta_pending_lead'

function setCookie(name: string, value: string, maxAgeSeconds: number) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax`
}

function getCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))
  return match ? decodeURIComponent(match[1]) : null
}

function ensureFbcCookie() {
  const params = new URLSearchParams(window.location.search)
  const fbclid = params.get('fbclid')

  if (!fbclid || getCookie(FBC_COOKIE_NAME)) {
    return
  }

  setCookie(FBC_COOKIE_NAME, `fb.1.${Date.now()}.${fbclid}`, 60 * 60 * 24 * 90)
}

function loadMetaPixelScript() {
  if (window.fbq) {
    return
  }

  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) {
      fbq.callMethod(...args)
      return
    }

    ;(fbq.queue = fbq.queue || []).push(args)
  } as FbqFunction

  if (!window._fbq) {
    window._fbq = fbq
  }

  window.fbq = fbq
  fbq.push = fbq
  fbq.loaded = true
  fbq.version = '2.0'
  fbq.queue = []

  const script = document.createElement('script')
  script.async = true
  script.src = 'https://connect.facebook.net/en_US/fbevents.js'
  document.head.appendChild(script)
}

export function initMetaPixel(): boolean {
  if (!META_PIXEL_ID || typeof window === 'undefined') {
    return false
  }

  loadMetaPixelScript()
  ensureFbcCookie()

  if (!window.__metaPixelInitialized) {
    window.fbq?.('init', META_PIXEL_ID)
    window.__metaPixelInitialized = true
  }

  return true
}

export function trackMetaPageView() {
  if (!initMetaPixel()) {
    return
  }

  window.fbq?.('track', 'PageView')
}

export function trackMetaStandardEvent(
  eventName: string,
  parameters?: MetaEventParameters,
  options?: { eventId?: string }
) {
  if (!initMetaPixel()) {
    return
  }

  if (options?.eventId) {
    window.fbq?.('track', eventName, parameters ?? {}, { eventID: options.eventId })
    return
  }

  window.fbq?.('track', eventName, parameters ?? {})
}

export function generateMetaEventId(prefix = 'meta') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`
  }

  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

export function storePendingMetaLead(payload: PendingMarketingLead) {
  if (typeof window === 'undefined') {
    return
  }

  try {
    sessionStorage.setItem(PENDING_LEAD_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage failures so checkout can continue
  }
}

export function consumePendingMetaLead(referenceNumber: string): PendingMarketingLead | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = sessionStorage.getItem(PENDING_LEAD_STORAGE_KEY)
    if (!raw) {
      return null
    }

    const pending = JSON.parse(raw) as PendingMarketingLead
    if (pending.referenceNumber !== referenceNumber) {
      return null
    }

    sessionStorage.removeItem(PENDING_LEAD_STORAGE_KEY)
    return pending
  } catch {
    return null
  }
}
