import {
  buildMetaLeadPayload,
  hashMetaValue,
  normalizeMetaPhone,
  splitMetaName,
} from '@/lib/meta-conversions'

describe('meta conversions helpers', () => {
  test('normalizes Philippine mobile numbers for Meta hashing', () => {
    expect(normalizeMetaPhone('0917 123 4567')).toBe('639171234567')
    expect(normalizeMetaPhone('+63 917 123 4567')).toBe('639171234567')
  })

  test('splits names into first and last names', () => {
    expect(splitMetaName('Juan Dela Cruz')).toEqual({
      firstName: 'juan',
      lastName: 'dela cruz',
    })
  })

  test('builds a hashed lead payload with browser identifiers', () => {
    const payload = buildMetaLeadPayload({
      eventId: 'lead_123',
      eventSourceUrl: 'https://example.com/checkout',
      email: 'Juan@example.com ',
      phone: '0917 123 4567',
      name: 'Juan Dela Cruz',
      value: 3899,
      currency: 'PHP',
      clientIpAddress: '203.0.113.10',
      clientUserAgent: 'Mozilla/5.0',
      fbc: 'fb.1.1234567890.abc123',
      fbp: 'fb.1.1234567890.987654321',
      externalId: 'lead_456',
    })

    expect(payload.event_name).toBe('Lead')
    expect(payload.event_id).toBe('lead_123')
    expect(payload.action_source).toBe('website')
    expect(payload.event_source_url).toBe('https://example.com/checkout')
    expect(payload.user_data.em).toEqual([hashMetaValue('juan@example.com')])
    expect(payload.user_data.ph).toEqual([hashMetaValue('639171234567')])
    expect(payload.user_data.fn).toEqual([hashMetaValue('juan')])
    expect(payload.user_data.ln).toEqual([hashMetaValue('dela cruz')])
    expect(payload.user_data.external_id).toEqual([hashMetaValue('lead_456')])
    expect(payload.user_data.client_ip_address).toBe('203.0.113.10')
    expect(payload.user_data.client_user_agent).toBe('Mozilla/5.0')
    expect(payload.user_data.fbc).toBe('fb.1.1234567890.abc123')
    expect(payload.user_data.fbp).toBe('fb.1.1234567890.987654321')
    expect(payload.custom_data).toEqual({
      value: 3899,
      currency: 'PHP',
      content_name: 'WebNegosyo Smart Menu System',
    })
  })
})
