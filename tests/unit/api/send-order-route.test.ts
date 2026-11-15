/**
 * @jest-environment node
 *
 * POST /api/messenger/send-order (staff session): after a successful send it
 * writes ONE chat-log line, because the send carries our `metadata: "wn"` and
 * its echo is skipped. A failed send logs nothing; a logging failure never
 * fails the route.
 */
import { describe, test, expect, beforeEach, jest } from '@jest/globals'
import { NextRequest } from 'next/server'

const mockCreateClient = jest.fn()
const mockGetActivePageById = jest.fn(() => Promise.resolve({ page_access_token: 'page-token' }))
const mockSendMessage = jest.fn(() => Promise.resolve(true))
const mockLogWebSend = jest.fn((input: unknown): Promise<void> => { void input; return Promise.resolve() })

jest.mock('@/lib/supabase/server', () => ({ createClient: mockCreateClient }))
jest.mock('@/lib/facebook/page-tokens', () => ({ getActivePageById: mockGetActivePageById }))
jest.mock('@/lib/facebook-api', () => ({ sendMessage: mockSendMessage }))
jest.mock('@/lib/messenger-message-formatter', () => ({ formatOrderMessage: () => 'formatted message' }))
jest.mock('@/lib/messenger/store-wording', () => ({ readStoreWording: async () => undefined }))
jest.mock('@/lib/messenger/web-send-log', () => ({ WEB_ORDER_LINE: '🧾 Sent the order summary', logWebSend: mockLogWebSend }))

const ORDER = { id: 'o1', tenant_id: 't1', customer_data: { messenger_psid: '24000000000001234' } }

function sessionClient() {
  const single = (data: unknown) => ({ single: () => Promise.resolve({ data, error: null }) })
  return {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u1' } }, error: null }) },
    from: (table: string) => {
      if (table === 'app_users') return { select: () => ({ eq: () => ({ eq: () => single({ role: 'admin' }) }) }) }
      if (table === 'orders') {
        return {
          select: () => ({ eq: () => ({ eq: () => single(ORDER) }) }),
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
        }
      }
      if (table === 'tenants') return { select: () => ({ eq: () => single({ id: 't1', name: 'Store', facebook_page_id: 'page-1' }) }) }
      if (table === 'order_items') return { select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }
      throw new Error(`Unexpected table: ${table}`)
    },
  }
}

function makeRequest(): NextRequest {
  return new NextRequest('https://store.example/api/messenger/send-order', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'o1', tenantId: 't1' }),
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockCreateClient.mockImplementation(async () => sessionClient())
  mockSendMessage.mockResolvedValue(true)
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/messenger/send-order', () => {
  test('writes one chat-log line for the order PSID after a successful send', async () => {
    const { POST } = await import('@/app/api/messenger/send-order/route')

    const response = await POST(makeRequest())

    expect(response.status).toBe(200)
    expect(mockLogWebSend).toHaveBeenCalledTimes(1)
    expect(mockLogWebSend).toHaveBeenCalledWith({ tenantId: 't1', psid: '24000000000001234', body: '🧾 Sent the order summary' })
  })

  test('writes no line when the send failed', async () => {
    mockSendMessage.mockResolvedValueOnce(false)
    const { POST } = await import('@/app/api/messenger/send-order/route')

    await POST(makeRequest())

    expect(mockLogWebSend).not.toHaveBeenCalled()
  })

  test('a chat-log failure never fails the route', async () => {
    mockLogWebSend.mockRejectedValueOnce(new Error('db down'))
    const { POST } = await import('@/app/api/messenger/send-order/route')

    const response = await POST(makeRequest())

    expect(response.status).toBe(200)
    expect((await response.json()).success).toBe(true)
  })
})
