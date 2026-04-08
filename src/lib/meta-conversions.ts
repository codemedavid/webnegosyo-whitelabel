import { createHash } from 'crypto'

const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim()
const META_ACCESS_TOKEN = process.env.META_CONVERSIONS_API_ACCESS_TOKEN?.trim()
const META_GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION?.trim() || 'v24.0'
const META_TEST_EVENT_CODE = process.env.META_TEST_EVENT_CODE?.trim()

export interface MetaLeadEventInput {
  eventId: string
  eventSourceUrl?: string
  email: string
  phone: string
  name: string
  value: number
  currency: string
  clientIpAddress?: string | null
  clientUserAgent?: string | null
  fbc?: string | null
  fbp?: string | null
  externalId?: string | null
}

interface MetaLeadPayload {
  event_name: string
  event_time: number
  action_source: string
  event_id: string
  event_source_url?: string
  user_data: Record<string, string | string[]>
  custom_data: {
    value: number
    currency: string
    content_name: string
  }
}

function normalizeValue(value: string) {
  return value.trim().toLowerCase()
}

export function hashMetaValue(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export function normalizeMetaPhone(phone: string) {
  const digits = phone.replace(/\D/g, '')

  if (digits.length === 11 && digits.startsWith('0')) {
    return `63${digits.slice(1)}`
  }

  return digits
}

export function splitMetaName(name: string) {
  const normalized = name.trim().replace(/\s+/g, ' ')
  if (!normalized) {
    return { firstName: '', lastName: '' }
  }

  const parts = normalized.split(' ')
  return {
    firstName: parts[0]?.toLowerCase() ?? '',
    lastName: parts.slice(1).join(' ').toLowerCase(),
  }
}

export function buildMetaLeadPayload(input: MetaLeadEventInput): MetaLeadPayload {
  const { firstName, lastName } = splitMetaName(input.name)
  const userData: Record<string, string | string[]> = {}

  if (input.email) {
    userData.em = [hashMetaValue(normalizeValue(input.email))]
  }

  if (input.phone) {
    const normalizedPhone = normalizeMetaPhone(input.phone)
    if (normalizedPhone) {
      userData.ph = [hashMetaValue(normalizedPhone)]
    }
  }

  if (firstName) {
    userData.fn = [hashMetaValue(firstName)]
  }

  if (lastName) {
    userData.ln = [hashMetaValue(lastName)]
  }

  if (input.externalId) {
    userData.external_id = [hashMetaValue(normalizeValue(input.externalId))]
  }

  if (input.clientIpAddress) {
    userData.client_ip_address = input.clientIpAddress
  }

  if (input.clientUserAgent) {
    userData.client_user_agent = input.clientUserAgent
  }

  if (input.fbc) {
    userData.fbc = input.fbc
  }

  if (input.fbp) {
    userData.fbp = input.fbp
  }

  return {
    event_name: 'Lead',
    event_time: Math.floor(Date.now() / 1000),
    action_source: 'website',
    event_id: input.eventId,
    ...(input.eventSourceUrl ? { event_source_url: input.eventSourceUrl } : {}),
    user_data: userData,
    custom_data: {
      value: input.value,
      currency: input.currency,
      content_name: 'WebNegosyo Smart Menu System',
    },
  }
}

export async function sendMetaLeadEvent(input: MetaLeadEventInput) {
  if (!META_PIXEL_ID || !META_ACCESS_TOKEN || !input.eventId) {
    return { skipped: true as const }
  }

  const response = await fetch(
    `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${META_PIXEL_ID}/events?access_token=${encodeURIComponent(META_ACCESS_TOKEN)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        data: [buildMetaLeadPayload(input)],
        ...(META_TEST_EVENT_CODE ? { test_event_code: META_TEST_EVENT_CODE } : {}),
      }),
      signal: AbortSignal.timeout(3000),
    }
  )

  if (!response.ok) {
    throw new Error(await response.text())
  }

  return response.json()
}
