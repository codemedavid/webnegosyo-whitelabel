import { synthesizeOperationalBrief, type BriefPermissions, type BriefSynthesisInput } from '@/lib/assistant/brief/signals'
import type { AdminDashboardData } from '@/lib/dashboard/load-admin-dashboard'

const ALL_PERMS: BriefPermissions = {
  orders: true,
  analytics: true,
  inventory: true,
  customers: true,
  expenses: true,
  cashManage: true,
  ownerOnly: true,
}

function makeDashboard(overrides: Partial<AdminDashboardData> = {}): AdminDashboardData {
  return {
    range: 'today',
    compareLabel: 'yesterday',
    generatedAt: Date.now(),
    overview: {
      basis: 'net_sales',
      bounds: { start: 1, end: 2, previousStart: 0, previousEnd: 1 },
      kpis: {
        sales: { key: 'sales', current: 18500, previous: 15000, change: 23.3, series: [], previousSeries: [] },
        orders: { key: 'orders', current: 42, previous: 35, change: 20, series: [], previousSeries: [] },
        avgOrder: { key: 'avgOrder', current: 440, previous: 428, change: 2.8, series: [], previousSeries: [] },
        customers: { key: 'customers', current: 38, previous: 30, change: 26.6, series: [], previousSeries: [] },
      },
      labels: [],
      topItems: [],
      channels: [],
      orderTypes: [],
      hours: [],
      busiestHour: null,
    },
    growth: null,
    notes: [],
    failed: false,
    ...overrides,
  }
}

function baseInput(overrides: Partial<BriefSynthesisInput> = {}): BriefSynthesisInput {
  return {
    store: { id: 't-1', name: 'Loly Cafe' },
    now: new Date('2026-12-11T04:15:00Z'), // 12:15 Asia/Manila (mid_service)
    requestedWindow: 'auto',
    durationMs: 140,
    flags: {
      inventoryEnabled: true,
      customerHubOn: true,
      menuEngineeringEnabled: true,
    },
    permissions: ALL_PERMS,
    liveOrders: {
      status: 'ok',
      data: {
        todayOrders: 42,
        todayRevenue: 18500,
        pendingOrders: 4,
        confirmedOrders: 2,
        preparingOrders: 3,
        readyOrders: 1,
      },
    },
    todayDashboard: { status: 'ok', data: makeDashboard() },
    weekDashboard: { status: 'ok', data: makeDashboard({ range: '7d', compareLabel: 'previous 7 days' }) },
    stock: {
      status: 'ok',
      data: {
        activeCount: 25,
        outCount: 1,
        lowCount: 2,
        stockValue: 12000,
        attention: [
          { id: 'ing-1', name: 'Matcha Powder', level: 'out', quantity: 0, reorderLevel: 500, unit: 'g' },
          { id: 'ing-2', name: 'Oat Milk', level: 'low', quantity: 2, reorderLevel: 6, unit: 'L' },
        ],
      },
    },
    staff: {
      status: 'ok',
      rows: [
        {
          actorUserId: 'u-2',
          actorName: 'Cashier Kim',
          posSales: 12,
          posSalesTotal: 5400,
          confirmed: 8,
          confirmedTotal: 3200,
          completed: 10,
          cancelled: 4,
          progressed: 8,
          lastActiveAt: '2026-12-11T04:00:00Z',
        },
      ],
    },
    cashShifts: {
      status: 'ok',
      summary: {
        count: 1,
        openCount: 1,
        countedCount: 0,
        countedCents: 0,
        netDifferenceCents: null,
        shortCount: 0,
        overCount: 0,
        exactCount: 0,
      },
    },
    billsDue: {
      status: 'ok',
      items: [{ billId: 'b-1', name: 'Meralco', dueOn: '2026-12-11', state: 'due_today', amountCents: 450000, daysLate: 0 }],
    },
    ...overrides,
  }
}

describe('operational brief signal synthesis', () => {
  test('prioritizes mid_service urgent signals first and exposes concrete actions & safety tiers', () => {
    const brief = synthesizeOperationalBrief(baseInput())

    expect(brief.window).toBe('mid_service')
    expect(brief.signals[0].id).toBe('orders-backlog')
    expect(brief.signals[0].severity).toBe('urgent')
    expect(brief.signals[0].safetyTier).toBe(0)
    expect(brief.signals.some((s) => s.id === 'stock-out')).toBe(true)
    expect(brief.signals.some((s) => s.id === 'bills-due')).toBe(true)
    expect(brief.signals.some((s) => s.id === 'staff-cancels')).toBe(true)
    expect(brief.tasks.length).toBeGreaterThan(0)
    expect(brief.kpis.map((k) => k.id)).toEqual(['today-sales', 'live-queue', 'stock-alerts', 'week-aov'])
  })

  test('degrades gracefully without fabricating zeros when modules are off or failed', () => {
    const brief = synthesizeOperationalBrief(
      baseInput({
        flags: {
          inventoryEnabled: false,
          customerHubOn: false,
          menuEngineeringEnabled: false,
        },
        permissions: {
          ...ALL_PERMS,
          orders: false,
          expenses: false,
          cashManage: false,
          ownerOnly: false,
        },
        liveOrders: { status: 'skipped' },
        todayDashboard: { status: 'failed' },
        weekDashboard: { status: 'failed' },
        stock: { status: 'skipped' },
        staff: { status: 'skipped' },
        cashShifts: { status: 'skipped' },
        billsDue: { status: 'skipped' },
      }),
    )

    expect(brief.kpis).toEqual([])
    expect(brief.signals).toEqual([])
    expect(brief.studioBetaEnabled).toBe(false)
    expect(brief.coverage.disabledModules).toEqual(
      expect.arrayContaining([
        'Orders (no permission)',
        'Inventory (feature off)',
        'Expenses (no permission)',
        'Cash Shifts (no permission)',
      ]),
    )
    expect(brief.coverage.missingDataNotes).toEqual(
      expect.arrayContaining([
        'Sales metrics could not be loaded cleanly right now.',
      ]),
    )
  })

  test('hides owner-only staff signals for non-owner accounts even if staff rows exist', () => {
    const brief = synthesizeOperationalBrief(
      baseInput({
        permissions: { ...ALL_PERMS, ownerOnly: false },
      }),
    )
    expect(brief.signals.some((s) => s.id === 'staff-cancels')).toBe(false)
  })
})
