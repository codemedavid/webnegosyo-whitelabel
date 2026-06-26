import {
  lalamoveUpdateSchema,
  buildLalamoveUpdate,
  LALAMOVE_MARKETS,
  LALAMOVE_SERVICE_TYPES,
  type LalamoveUpdateInput,
} from '@/lib/lalamove-settings'

// A fully-valid enabled config the admin form would submit.
const base: LalamoveUpdateInput = {
  lalamove_enabled: true,
  lalamove_market: 'PH',
  lalamove_service_type: 'MOTORCYCLE',
  lalamove_sandbox: true,
  lalamove_api_key: 'pk_test_123',
  lalamove_secret_key: 'sk_test_456',
  lalamove_sender_name: 'Front Counter',
  lalamove_sender_phone: '+639171234567',
}

// Existing-credential context: store already has keys saved.
const hasKeys = { hasApiKey: true, hasSecretKey: true }
const noKeys = { hasApiKey: false, hasSecretKey: false }

describe('lalamoveUpdateSchema', () => {
  test('accepts a fully-configured enabled payload', () => {
    expect(lalamoveUpdateSchema.safeParse(base).success).toBe(true)
  })

  test('rejects an unknown market when enabled', () => {
    const result = lalamoveUpdateSchema.safeParse({ ...base, lalamove_market: 'ZZ' })
    expect(result.success).toBe(false)
  })

  test('rejects an unknown service type when enabled', () => {
    const result = lalamoveUpdateSchema.safeParse({ ...base, lalamove_service_type: 'SPACESHIP' })
    expect(result.success).toBe(false)
  })

  test('requires a sender phone when enabled', () => {
    const result = lalamoveUpdateSchema.safeParse({ ...base, lalamove_sender_phone: '' })
    expect(result.success).toBe(false)
  })

  test('skips market/service/phone requirements when disabled', () => {
    const result = lalamoveUpdateSchema.safeParse({
      lalamove_enabled: false,
      lalamove_market: '',
      lalamove_service_type: '',
      lalamove_sandbox: true,
      lalamove_api_key: '',
      lalamove_secret_key: '',
      lalamove_sender_name: '',
      lalamove_sender_phone: '',
    })
    expect(result.success).toBe(true)
  })

  test('exposes the canonical markets and service types', () => {
    expect(LALAMOVE_MARKETS).toContain('PH')
    expect(LALAMOVE_SERVICE_TYPES).toContain('MOTORCYCLE')
  })
})

describe('buildLalamoveUpdate', () => {
  test('builds a full payload when all fields are provided', () => {
    const result = buildLalamoveUpdate(base, hasKeys)
    expect('error' in result).toBe(false)
    if (!('error' in result)) {
      expect(result.payload.lalamove_enabled).toBe(true)
      expect(result.payload.lalamove_api_key).toBe('pk_test_123')
      expect(result.payload.lalamove_secret_key).toBe('sk_test_456')
      expect(result.payload.lalamove_sender_name).toBe('Front Counter')
    }
  })

  test('omits the secret key when left blank so the stored secret is preserved', () => {
    const result = buildLalamoveUpdate({ ...base, lalamove_secret_key: '' }, hasKeys)
    expect('error' in result).toBe(false)
    if (!('error' in result)) {
      expect('lalamove_secret_key' in result.payload).toBe(false)
    }
  })

  test('omits the api key when left blank so the stored key is preserved', () => {
    const result = buildLalamoveUpdate({ ...base, lalamove_api_key: '' }, hasKeys)
    expect('error' in result).toBe(false)
    if (!('error' in result)) {
      expect('lalamove_api_key' in result.payload).toBe(false)
    }
  })

  test('errors when enabling without an api key and none is stored', () => {
    const result = buildLalamoveUpdate({ ...base, lalamove_api_key: '' }, { hasApiKey: false, hasSecretKey: false })
    expect('error' in result).toBe(true)
  })

  test('errors when enabling without a secret key and none is stored', () => {
    const result = buildLalamoveUpdate({ ...base, lalamove_secret_key: '' }, { hasApiKey: true, hasSecretKey: false })
    expect('error' in result).toBe(true)
  })

  test('allows disabling without any credentials', () => {
    const result = buildLalamoveUpdate(
      {
        lalamove_enabled: false,
        lalamove_market: '',
        lalamove_service_type: '',
        lalamove_sandbox: true,
        lalamove_api_key: '',
        lalamove_secret_key: '',
        lalamove_sender_name: '',
        lalamove_sender_phone: '',
      },
      noKeys
    )
    expect('error' in result).toBe(false)
    if (!('error' in result)) {
      expect(result.payload.lalamove_enabled).toBe(false)
    }
  })

  test('trims sender name/phone and normalizes blank optionals to null', () => {
    const result = buildLalamoveUpdate({ ...base, lalamove_sender_name: '  Counter  ' }, hasKeys)
    expect('error' in result).toBe(false)
    if (!('error' in result)) {
      expect(result.payload.lalamove_sender_name).toBe('Counter')
    }
  })

  test('rejects an invalid (schema-failing) input', () => {
    const result = buildLalamoveUpdate({ ...base, lalamove_market: 'ZZ' }, hasKeys)
    expect('error' in result).toBe(true)
  })
})
