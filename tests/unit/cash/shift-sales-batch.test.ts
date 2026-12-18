/**
 * The Shifts tab's total card adds up every shift it reads. QA found a range
 * of 44 drawers totalled from the first 40 only, so the batch now reads every
 * shift of the longest range the date picker allows, a few calls at a time.
 */
import { readSalesForShifts, SHIFT_SALES_CONCURRENCY, SHIFT_SALES_LOOKUP_LIMIT } from '@/lib/cash/shift-sales-batch'
import { readShiftSales } from '@/lib/cash/shift-sales'
import { PICKER_MAX_DAYS } from '@/lib/date-picker/picker-period'
import type { CashRpcClient } from '@/lib/cash/cash-rpc'

jest.mock('@/lib/cash/shift-sales', () => ({ readShiftSales: jest.fn() }))
const mockedRead = readShiftSales as jest.MockedFunction<typeof readShiftSales>
const client = { rpc: jest.fn() } as unknown as CashRpcClient
const ids = (n: number) => Array.from({ length: n }, (_, i) => `shift-${i + 1}`)

describe('readSalesForShifts', () => {
  beforeEach(() => mockedRead.mockReset())

  it('reads all 44 drawers of a 30-day range, not just the first 40', async () => {
    let inFlight = 0
    let peak = 0
    mockedRead.mockImplementation(async (_client, id) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 1))
      inFlight -= 1
      return { ok: true, data: { id } } as never
    })
    const result = await readSalesForShifts(client, ids(44))
    expect(result.size).toBe(44)
    expect([...result.keys()]).toEqual(expect.arrayContaining(ids(44)))
    expect(peak).toBeLessThanOrEqual(SHIFT_SALES_CONCURRENCY)
  })

  it('keeps the Shifts figures as they were: no cashier scope is asked for', async () => {
    mockedRead.mockResolvedValue({ ok: true, data: {} } as never)
    await readSalesForShifts(client, ids(3))
    for (const call of mockedRead.mock.calls) expect(call).toHaveLength(2)
  })

  it('covers the longest picker range at a busy store, and stops at the limit', async () => {
    expect(SHIFT_SALES_LOOKUP_LIMIT).toBeGreaterThanOrEqual(PICKER_MAX_DAYS * 4)
    mockedRead.mockResolvedValue({ ok: true, data: {} } as never)
    const result = await readSalesForShifts(client, ids(12), { limit: 10 })
    expect(result.size).toBe(10)
  })
})
