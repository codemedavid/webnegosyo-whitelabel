import 'server-only'

import { ORDER_BACKEND_TENANT_COLUMNS, type OrderBackendTenantFields } from '@/lib/order-backend'
import { createClient } from '@/lib/supabase/server'
import { canManageStaff, hasPermission } from '@/lib/staff-permissions'
import { readLiveOrderStats } from '@/lib/dashboard/live-orders'
import { loadAdminDashboard } from '@/lib/dashboard/load-admin-dashboard'
import { getIngredients } from '@/lib/inventory/ingredients-service'
import { summarizeStock } from '@/lib/assistant/insights/inventory-status'
import { createLogger } from '@/lib/logger'
import { loadOrderStatusEvents } from '@/lib/staff-activity/staff-activity-service'
import { summarizeStaffActivity } from '@/lib/staff-activity/order-event'
import { activityWindow } from '@/lib/staff-activity/activity-period'
import { readShiftsForDay, summarizeCashShifts } from '@/lib/cash/shifts-read'
import { readBillBoard } from '@/lib/expenses/bills/bills-read'
import { billsDue } from '@/lib/expenses/bill-schedule'
import { todayInManila } from '@/lib/expenses/manila-date'
import type { AssistantCaller, AssistantTenantFlags } from '@/lib/assistant/tools/registry'
import { synthesizeOperationalBrief, type BillDueItem, type BriefPermissions } from './signals'
import type { BriefWindowParam, OperationalBrief } from './types'

const log = createLogger('[assistant-brief]', 'DEBUG_ASSISTANT')
const BRIEF_READ_TIMEOUT_MS = 8_000
const BILL_HORIZON_DAYS = 3

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Brief read timed out after ${ms}ms`)), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

async function safeRead<T>(enabled: boolean, loader: () => Promise<T>): Promise<{ status: 'ok'; data: T } | { status: 'skipped' } | { status: 'failed' }> {
  if (!enabled) return { status: 'skipped' }
  try {
    return { status: 'ok', data: await withTimeout(loader(), BRIEF_READ_TIMEOUT_MS) }
  } catch (error) {
    log.debug('Brief reader failed', {
      reason: error instanceof Error ? error.name : 'unknown',
    })
    return { status: 'failed' }
  }
}

export async function loadOperationalBrief(params: {
  store: { id: string; name: string }
  caller: AssistantCaller
  flags: AssistantTenantFlags
  requestedWindow: BriefWindowParam
}): Promise<OperationalBrief> {
  const startedAt = Date.now()
  const now = new Date()
  const todayManila = todayInManila(now)
  const session = await createClient()

  const permissions: BriefPermissions = {
    orders: hasPermission(params.caller, 'orders'),
    analytics: hasPermission(params.caller, 'analytics'),
    inventory: hasPermission(params.caller, 'inventory'),
    customers: hasPermission(params.caller, 'customers'),
    expenses: hasPermission(params.caller, 'expenses'),
    cashManage: hasPermission(params.caller, 'cash_manage'),
    ownerOnly: canManageStaff(params.caller),
  }

  const includeGrowth = params.flags.customerHubOn && permissions.customers
  const [
    liveOrdersRes,
    todayDashRes,
    weekDashRes,
    stockRes,
    staffRes,
    cashRes,
    billsRes,
  ] = await Promise.all([
    safeRead(permissions.orders, async () => {
      const { data, error } = await session.from('tenants').select(ORDER_BACKEND_TENANT_COLUMNS).eq('id', params.store.id).single()
      if (error || !data) return null
      // The database column is text. readLiveOrderStats validates the pin through resolveOrderBackend.
      return readLiveOrderStats({ ...(data as OrderBackendTenantFields), id: params.store.id })
    }),
    safeRead(permissions.analytics, () =>
      loadAdminDashboard(params.store.id, {
        range: 'today',
        outletId: null,
        includeOverview: true,
        includeGrowth: false,
      }),
    ),
    safeRead(permissions.analytics || includeGrowth, () =>
      loadAdminDashboard(params.store.id, {
        range: '7d',
        outletId: null,
        includeOverview: permissions.analytics,
        includeGrowth,
      }),
    ),
    safeRead(params.flags.inventoryEnabled && permissions.inventory, async () => {
      const [ingredients, unitsRes] = await Promise.all([
        getIngredients(params.store.id),
        session.from('inventory_units').select('id, abbreviation').eq('tenant_id', params.store.id),
      ])
      const unitById = new Map((unitsRes.data ?? []).map((u) => [u.id, u.abbreviation]))
      return summarizeStock(ingredients, unitById)
    }),
    safeRead(permissions.ownerOnly, async () => {
      const window = activityWindow('today', now.getTime())
      const page = await loadOrderStatusEvents(params.store.id, {
        sinceIso: new Date(window.startMs).toISOString(),
        untilIso: new Date(window.endMs).toISOString(),
      })
      if (page.isTruncated) throw new Error('Incomplete staff activity')
      return summarizeStaffActivity(page.events, window)
    }),
    safeRead(permissions.cashManage && params.flags.isPlatformOrders === true, async () => {
      const shifts = await readShiftsForDay(session, {
        tenantId: params.store.id,
        day: todayManila,
        outletId: null,
      })
      return summarizeCashShifts(shifts)
    }),
    safeRead(permissions.expenses, async () => {
      const board = await readBillBoard(session, params.store.id, todayManila, null)
      const billById = new Map(board.bills.map((b) => [b.id, b]))
      const occurrences = billsDue(board.bills, {
        today: todayManila,
        payments: board.payments,
        marks: board.marks,
        horizonDays: BILL_HORIZON_DAYS,
      })
      const dueItems: BillDueItem[] = occurrences
        .filter((occ) => occ.state === 'late' || occ.state === 'due_today' || occ.state === 'due_soon')
        .map((occ) => ({
          billId: occ.billId,
          name: billById.get(occ.billId)?.name ?? 'Bill',
          dueOn: occ.dueOn,
          state: occ.state as 'late' | 'due_today' | 'due_soon',
          amountCents: occ.amountCents,
          daysLate: occ.daysLate,
        }))
      return dueItems
    }),
  ])

  return synthesizeOperationalBrief({
    store: params.store,
    now,
    requestedWindow: params.requestedWindow,
    durationMs: Date.now() - startedAt,
    flags: params.flags,
    permissions,
    liveOrders: liveOrdersRes,
    todayDashboard: todayDashRes,
    weekDashboard: weekDashRes,
    stock: stockRes,
    staff: staffRes.status === 'ok' ? { status: 'ok', rows: staffRes.data } : staffRes,
    cashShifts: cashRes.status === 'ok' ? { status: 'ok', summary: cashRes.data } : cashRes,
    billsDue: billsRes.status === 'ok' ? { status: 'ok', items: billsRes.data } : billsRes,
  })
}
