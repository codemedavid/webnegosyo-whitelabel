import { mayPayForStore, paidOnProblem, receiptObjectPath, receiptSubmissionSchema } from '@/lib/billing/receipt-submission'

const T = '11111111-1111-4111-8111-111111111111'

describe('receipt submission rules', () => {
  it('lets only the owner or a store-wide admin of THIS store send a receipt', () => {
    expect(mayPayForStore({ role: 'admin', tenant_id: T, is_owner: true, outlet_id: null }, T)).toBe(true)
    expect(mayPayForStore({ role: 'admin', tenant_id: T, is_owner: false, outlet_id: null }, T)).toBe(true)
    expect(mayPayForStore({ role: 'admin', tenant_id: T, is_owner: false, outlet_id: 'o1' }, T)).toBe(false)
    expect(mayPayForStore({ role: 'admin', tenant_id: 'other', is_owner: true, outlet_id: null }, T)).toBe(false)
    expect(mayPayForStore({ role: 'superadmin', tenant_id: null, is_owner: false, outlet_id: null }, T)).toBe(false)
    expect(mayPayForStore(null, T)).toBe(false)
  })

  it('validates the form the way the table does', () => {
    const ok = receiptSubmissionSchema.safeParse({ tenantId: T, amountPhp: '1,499'.replace(',', ''), method: 'gcash', reference: ' 1234 5678 ', paidOn: '2026-12-10' })
    expect(ok.success && ok.data).toMatchObject({ amountPhp: 1499, reference: '1234 5678', note: null })
    expect(receiptSubmissionSchema.safeParse({ tenantId: T, amountPhp: 0, method: 'gcash', reference: '12345', paidOn: '2026-12-10' }).success).toBe(false)
    expect(receiptSubmissionSchema.safeParse({ tenantId: T, amountPhp: 10, method: 'cash', reference: '12345', paidOn: '2026-12-10' }).success).toBe(false)
    expect(receiptSubmissionSchema.safeParse({ tenantId: T, amountPhp: 10, method: 'gcash', reference: 'abc', paidOn: '2026-12-10' }).success).toBe(false)
  })

  it('refuses a future payment date and a very old one', () => {
    expect(paidOnProblem('2026-12-12', '2026-12-11')).toMatch(/future/)
    expect(paidOnProblem('2026-06-01', '2026-12-11')).toMatch(/too old/)
    expect(paidOnProblem('2026-12-11', '2026-12-11')).toBeNull()
  })

  it('files a receipt under its own store, matching the table CHECK', () => {
    const path = receiptObjectPath(T.toUpperCase(), '22222222-2222-4222-8222-222222222222', 'jpg')
    expect(path).toBe(`${T}/22222222-2222-4222-8222-222222222222.jpg`)
    expect(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/.test(path)).toBe(true)
  })
})
