import { formatCount, formatMoney } from '@/lib/reports/format'
import { toCents } from '@/lib/reports/money'
import type { OrderStats } from '@/lib/order-stats'
import type { AdminDashboardData } from '@/lib/dashboard/load-admin-dashboard'
import type { StockStatus } from '@/lib/assistant/insights/inventory-status'
import type { StaffActivityRow } from '@/lib/staff-activity/order-event'
import type { CashShiftSummary } from '@/lib/cash/shifts-read'
import type { AssistantTenantFlags } from '@/lib/assistant/tools/registry'
import type {
  BriefCoverage,
  BriefKpi,
  BriefSignal,
  BriefTask,
  BriefWindowParam,
  OperatingWindow,
  OperationalBrief,
  SignalSeverity,
} from './types'
import { WINDOW_META, resolveOperatingWindow } from './windows'

export interface BillDueItem {
  billId: string
  name: string
  dueOn: string
  state: 'late' | 'due_today' | 'due_soon'
  amountCents: number | null
  daysLate: number
}

export interface BriefPermissions {
  orders: boolean
  analytics: boolean
  inventory: boolean
  customers: boolean
  expenses: boolean
  cashManage: boolean
  ownerOnly: boolean
}

export interface BriefSynthesisInput {
  store: { id: string; name: string }
  now: Date
  requestedWindow: BriefWindowParam
  durationMs: number
  flags: AssistantTenantFlags
  permissions: BriefPermissions
  liveOrders: { status: 'ok'; data: OrderStats | null } | { status: 'skipped' } | { status: 'failed' }
  todayDashboard: { status: 'ok'; data: AdminDashboardData } | { status: 'skipped' } | { status: 'failed' }
  weekDashboard: { status: 'ok'; data: AdminDashboardData } | { status: 'skipped' } | { status: 'failed' }
  stock: { status: 'ok'; data: StockStatus } | { status: 'skipped' } | { status: 'failed' }
  staff: { status: 'ok'; rows: readonly StaffActivityRow[] } | { status: 'skipped' } | { status: 'failed' }
  cashShifts: { status: 'ok'; summary: CashShiftSummary } | { status: 'skipped' } | { status: 'failed' }
  billsDue: { status: 'ok'; items: readonly BillDueItem[] } | { status: 'skipped' } | { status: 'failed' }
}

const SEVERITY_WEIGHT: Readonly<Record<SignalSeverity, number>> = {
  urgent: 3,
  watch: 2,
  opportunity: 1,
}

function formatPeso(value: number): string {
  return formatMoney(toCents(value), { centavos: Math.abs(value) < 1000 && !Number.isInteger(value) })
}

const MAX_SIGNALS = 8
const MAX_TASKS = 5
const MAX_KPIS = 4

function rankSignals(signals: readonly BriefSignal[], activeWindow: OperatingWindow): BriefSignal[] {
  return [...signals].sort((a, b) => {
    // Urgent operational issues always surface first regardless of time window.
    const aUrgent = a.severity === 'urgent' ? 1 : 0
    const bUrgent = b.severity === 'urgent' ? 1 : 0
    if (aUrgent !== bUrgent) return bUrgent - aUrgent

    const aInWindow =
      a.window === activeWindow || (activeWindow === 'slow_afternoon' && a.window === 'weekly_growth') ? 1 : 0
    const bInWindow =
      b.window === activeWindow || (activeWindow === 'slow_afternoon' && b.window === 'weekly_growth') ? 1 : 0
    if (aInWindow !== bInWindow) return bInWindow - aInWindow

    const sevDiff = SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity]
    if (sevDiff !== 0) return sevDiff

    return (b.pesoImpact ?? 0) - (a.pesoImpact ?? 0)
  })
}

function buildKpis(input: BriefSynthesisInput): BriefKpi[] {
  const kpis: BriefKpi[] = []

  if (input.todayDashboard.status === 'ok' && !input.todayDashboard.data.failed && input.todayDashboard.data.overview) {
    const { sales, orders } = input.todayDashboard.data.overview.kpis
    kpis.push({
      id: 'today-sales',
      label: input.todayDashboard.data.overview.basis === 'net_sales' ? 'Net sales today' : 'Sales today',
      value: formatPeso(sales.current),
      changePct: sales.change,
      hint: `${formatCount(orders.current)} orders vs ${input.todayDashboard.data.compareLabel}`,
      tone: sales.change !== null && sales.change < -15 ? 'warning' : 'neutral',
    })
  }

  if (input.liveOrders.status === 'ok' && input.liveOrders.data) {
    const stats = input.liveOrders.data
    const waiting = stats.pendingOrders + stats.confirmedOrders + stats.preparingOrders
    kpis.push({
      id: 'live-queue',
      label: 'Live queue',
      value: `${formatCount(waiting)} active`,
      hint: `${formatCount(stats.pendingOrders)} waiting · ${formatCount(stats.preparingOrders)} prepping`,
      tone: stats.pendingOrders >= 3 ? 'danger' : waiting > 0 ? 'warning' : 'positive',
    })
  }

  if (input.stock.status === 'ok') {
    const { outCount, lowCount, activeCount } = input.stock.data
    kpis.push({
      id: 'stock-alerts',
      label: 'Stock health',
      value: outCount > 0 ? `${formatCount(outCount)} out` : lowCount > 0 ? `${formatCount(lowCount)} low` : 'All stocked',
      hint: `${formatCount(lowCount)} low across ${formatCount(activeCount)} items`,
      tone: outCount > 0 ? 'danger' : lowCount > 0 ? 'warning' : 'positive',
    })
  }

  if (input.weekDashboard.status === 'ok' && !input.weekDashboard.data.failed && input.weekDashboard.data.overview) {
    const { avgOrder } = input.weekDashboard.data.overview.kpis
    kpis.push({
      id: 'week-aov',
      label: '7-day avg order',
      value: formatPeso(avgOrder.current),
      changePct: avgOrder.change,
      hint: `vs ${input.weekDashboard.data.compareLabel}`,
      tone: 'neutral',
    })
  } else if (input.billsDue.status === 'ok' && input.billsDue.items.length > 0) {
    const totalCents = input.billsDue.items.reduce((sum, bill) => sum + (bill.amountCents ?? 0), 0)
    kpis.push({
      id: 'bills-due',
      label: 'Bills due (3d)',
      value: `${formatCount(input.billsDue.items.length)} due`,
      hint: totalCents > 0 ? `Est. ${formatMoney(totalCents)}` : 'Check amounts in Expenses',
      tone: input.billsDue.items.some((b) => b.state === 'late' || b.state === 'due_today') ? 'warning' : 'neutral',
    })
  }

  return kpis.slice(0, MAX_KPIS)
}

function buildCoverage(input: BriefSynthesisInput): BriefCoverage {
  const activeModules: string[] = []
  const disabledModules: string[] = []
  const missingDataNotes: string[] = []

  if (input.permissions.orders && input.liveOrders.status === 'ok' && input.liveOrders.data) {
    activeModules.push('Live Orders')
  } else if (!input.permissions.orders) {
    disabledModules.push('Orders (no permission)')
  } else if (input.liveOrders.status === 'failed' || (input.liveOrders.status === 'ok' && !input.liveOrders.data)) {
    missingDataNotes.push('Live orders could not be loaded right now.')
  }

  if (input.permissions.analytics) {
    const todayOk = input.todayDashboard.status === 'ok' && !input.todayDashboard.data.failed
    const weekOk = input.weekDashboard.status === 'ok' && !input.weekDashboard.data.failed
    if (todayOk || weekOk) activeModules.push('Sales & Growth')
    if (!todayOk || !weekOk) {
      missingDataNotes.push('Sales metrics could not be loaded cleanly right now.')
    }
  } else {
    disabledModules.push('Analytics (no permission)')
  }

  if (input.flags.inventoryEnabled && input.permissions.inventory) {
    if (input.stock.status === 'ok') activeModules.push('Inventory')
    else if (input.stock.status === 'failed') missingDataNotes.push('Inventory stock could not be loaded right now.')
  } else {
    disabledModules.push(input.flags.inventoryEnabled ? 'Inventory (no permission)' : 'Inventory (feature off)')
  }

  if (input.flags.customerHubOn && input.permissions.customers) {
    if (input.weekDashboard.status === 'ok' && input.weekDashboard.data.growth) activeModules.push('Customer Hub')
    else missingDataNotes.push('Customer activity could not be loaded right now.')
  } else disabledModules.push(input.flags.customerHubOn ? 'Customers (no permission)' : 'Customer Hub (feature off)')

  if (input.permissions.expenses) {
    if (input.billsDue.status === 'ok') activeModules.push('Bills & Expenses')
    else if (input.billsDue.status === 'failed') missingDataNotes.push('Bills to pay could not be loaded right now.')
  } else {
    disabledModules.push('Expenses (no permission)')
  }

  if (input.permissions.cashManage) {
    if (input.cashShifts.status === 'ok') activeModules.push('Cash Shifts')
    else if (input.cashShifts.status === 'skipped') disabledModules.push('Cash Shifts (unsupported backend)')
    else if (input.cashShifts.status === 'failed') missingDataNotes.push('Cash shift status could not be loaded right now.')
  } else {
    disabledModules.push('Cash Shifts (no permission)')
  }

  if (input.staff.status === 'failed') missingDataNotes.push('Staff activity could not be loaded right now.')
  return { activeModules, disabledModules, missingDataNotes }
}

function collectSignals(input: BriefSynthesisInput): BriefSignal[] {
  const signals: BriefSignal[] = []

  // 1. Live Orders Queue (Mid-Service)
  if (input.liveOrders.status === 'ok' && input.liveOrders.data) {
    const stats = input.liveOrders.data
    if (stats.pendingOrders >= 3) {
      signals.push({
        id: 'orders-backlog',
        window: 'mid_service',
        severity: 'urgent',
        category: 'orders',
        title: `${formatCount(stats.pendingOrders)} orders waiting confirmation`,
        summary: `${formatCount(stats.preparingOrders)} more in prep. Confirm waiting tickets so diners aren’t left guessing.`,
        evidence: `${formatCount(stats.pendingOrders)} pending · ${formatCount(stats.confirmedOrders)} confirmed · ${formatCount(stats.readyOrders)} ready`,
        pesoImpact: null,
        safetyTier: 0,
        primaryAction: { kind: 'link', label: 'Open Orders', path: '/orders' },
        secondaryAction: { kind: 'owl_prompt', label: 'Check live queue', prompt: 'How many orders are waiting right now?' },
      })
    } else if (stats.pendingOrders + stats.confirmedOrders + stats.preparingOrders > 0) {
      signals.push({
        id: 'orders-active',
        window: 'mid_service',
        severity: 'watch',
        category: 'orders',
        title: `${formatCount(stats.pendingOrders + stats.confirmedOrders + stats.preparingOrders)} active tickets in service`,
        summary: `${formatCount(stats.pendingOrders)} awaiting confirmation, ${formatCount(stats.confirmedOrders)} confirmed and ${formatCount(stats.preparingOrders)} preparing.`,
        evidence: `${formatCount(stats.todayOrders)} orders today`,
        pesoImpact: null,
        safetyTier: 0,
        primaryAction: { kind: 'link', label: 'View Queue', path: '/orders' },
      })
    }
  }

  // 2. Inventory Out / Low Stock (Pre-Open & Mid-Service)
  if (input.stock.status === 'ok') {
    const { outCount, lowCount, attention } = input.stock.data
    if (outCount > 0) {
      const names = attention.filter((r) => r.level === 'out').slice(0, 3).map((r) => r.name).join(', ')
      signals.push({
        id: 'stock-out',
        window: 'pre_open',
        severity: 'urgent',
        category: 'inventory',
        title: `${formatCount(outCount)} ingredient${outCount === 1 ? '' : 's'} out of stock`,
        summary: `${names} hit zero. Restock or 86 affected dishes before diners order them.`,
        evidence: `${formatCount(outCount)} out · ${formatCount(lowCount)} low`,
        pesoImpact: null,
        safetyTier: 2,
        primaryAction: {
          kind: 'owl_prompt',
          label: 'Update stock with Owl',
          prompt: `Which dishes depend on ${attention[0]?.name ?? 'my out-of-stock ingredients'}, or help me record a stock update?`,
        },
        secondaryAction: { kind: 'link', label: 'Open Inventory', path: '/inventory' },
      })
    } else if (lowCount > 0) {
      const topLow = attention.slice(0, 3).map((r) => `${r.name} (${r.quantity}${r.unit ? ` ${r.unit}` : ''})`).join(', ')
      signals.push({
        id: 'stock-low',
        window: 'pre_open',
        severity: 'watch',
        category: 'inventory',
        title: `${formatCount(lowCount)} ingredient${lowCount === 1 ? '' : 's'} below reorder level`,
        summary: `Running low on ${topLow}. Plan a supplier restock before the next rush.`,
        evidence: `${formatCount(lowCount)} items at or below reorder threshold`,
        pesoImpact: null,
        safetyTier: 2,
        primaryAction: {
          kind: 'owl_prompt',
          label: 'Review low stock',
          prompt: 'What stock is running low and what should I restock first?',
        },
        secondaryAction: { kind: 'link', label: 'Open Inventory', path: '/inventory' },
      })
    }
  }

  // 3. Bills Due / Overdue (Pre-Open & Money)
  if (input.billsDue.status === 'ok' && input.billsDue.items.length > 0) {
    const urgentBills = input.billsDue.items.filter((b) => b.state === 'late' || b.state === 'due_today')
    const list = urgentBills.length > 0 ? urgentBills : input.billsDue.items
    const estCents = list.reduce((sum, b) => sum + (b.amountCents ?? 0), 0)
    const names = list.slice(0, 2).map((b) => b.name).join(', ')
    signals.push({
      id: 'bills-due',
      window: 'pre_open',
      severity: urgentBills.length > 0 ? 'urgent' : 'watch',
      category: 'money',
      title: urgentBills.length > 0
        ? `${formatCount(urgentBills.length)} bill${urgentBills.length === 1 ? '' : 's'} due today or overdue`
        : `${formatCount(list.length)} bill${list.length === 1 ? '' : 's'} due within 3 days`,
      summary: `${names}${list.length > 2 ? ` +${list.length - 2} more` : ''}${estCents > 0 ? ` (~${formatMoney(estCents)})` : ''}.`,
      evidence: list[0]?.state === 'late' ? `${list[0].name} is ${list[0].daysLate}d past due` : `Next due ${list[0]?.dueOn}`,
      pesoImpact: estCents > 0 ? Math.round(estCents / 100) : null,
      safetyTier: 0,
      primaryAction: { kind: 'link', label: 'Open Expenses', path: '/expenses' },
    })
  }

  // 4. Today Sales Pace (Mid-Service / Day-Close)
  if (input.todayDashboard.status === 'ok' && !input.todayDashboard.data.failed && input.todayDashboard.data.overview) {
    const { sales, orders } = input.todayDashboard.data.overview.kpis
    if (sales.change !== null && sales.change <= -20 && sales.previous > 0) {
      const gap = Math.max(0, Math.round(sales.previous - sales.current))
      signals.push({
        id: 'sales-pace-dip',
        window: 'mid_service',
        severity: 'watch',
        category: 'sales',
        title: `Today’s sales are ${Math.abs(Math.round(sales.change))}% below ${input.todayDashboard.data.compareLabel}`,
        summary: `Sitting at ${formatPeso(sales.current)} across ${formatCount(orders.current)} orders vs ${formatPeso(sales.previous)}. Consider a quick-hour push.`,
        evidence: `${formatPeso(gap)} gap vs comparison window`,
        pesoImpact: gap,
        safetyTier: 2,
        primaryAction: {
          kind: 'owl_prompt',
          label: 'Suggest a boost promo',
          prompt: 'Sales are behind today. Suggest a promo or offer I can launch right now.',
        },
      })
    } else if (sales.change !== null && sales.change >= 15 && sales.current > 0) {
      signals.push({
        id: 'sales-pace-strong',
        window: 'day_close',
        severity: 'opportunity',
        category: 'sales',
        title: `Strong day: sales up ${Math.round(sales.change)}%`,
        summary: `${formatPeso(sales.current)} across ${formatCount(orders.current)} orders today.`,
        evidence: `vs ${formatPeso(sales.previous)} (${input.todayDashboard.data.compareLabel})`,
        pesoImpact: Math.round(sales.current),
        safetyTier: 0,
        primaryAction: {
          kind: 'owl_prompt',
          label: 'See what drove today',
          prompt: 'How were sales today and what sold best?',
        },
      })
    }
  }

  // 5. Cash Shifts Open / Short (Day-Close)
  if (input.cashShifts.status === 'ok') {
    const s = input.cashShifts.summary
    if (s.shortCount > 0 && s.netDifferenceCents !== null && s.netDifferenceCents < 0) {
      const shortageCents = Math.abs(s.netDifferenceCents)
      signals.push({
        id: 'cash-short',
        window: 'day_close',
        severity: 'urgent',
        category: 'money',
        title: `${formatCount(s.shortCount)} cash shift${s.shortCount === 1 ? '' : 's'} closed short (${formatMoney(shortageCents, { centavos: true })})`,
        summary: 'Review drawer counts, payouts, or voided orders before closing the business day.',
        evidence: `${formatCount(s.countedCount)} counted shift${s.countedCount === 1 ? '' : 's'} today`,
        pesoImpact: shortageCents / 100,
        safetyTier: 0,
        primaryAction: { kind: 'link', label: 'Review Cash', path: '/cash' },
      })
    } else if (s.openCount > 0) {
      signals.push({
        id: 'cash-open-shifts',
        window: 'day_close',
        severity: 'watch',
        category: 'money',
        title: `${formatCount(s.openCount)} cash shift${s.openCount === 1 ? ' is' : 's are'} still open`,
        summary: 'Count the drawer and close open shifts when service wraps up.',
        evidence: `${formatCount(s.count)} total shift${s.count === 1 ? '' : 's'} logged today`,
        pesoImpact: null,
        safetyTier: 0,
        primaryAction: { kind: 'link', label: 'Open Shifts', path: '/cash' },
      })
    }
  }

  // 6. Staff Cancellations Watch (Owner Only, Day-Close)
  if (input.permissions.ownerOnly && input.staff.status === 'ok') {
    const highCancel = input.staff.rows.filter((r) => r.cancelled >= 3)
    if (highCancel.length > 0) {
      const top = highCancel[0]
      signals.push({
        id: 'staff-cancels',
        window: 'day_close',
        severity: 'watch',
        category: 'staff',
        title: `${formatCount(top.cancelled)} cancellations under ${top.actorName} (24h)`,
        summary: 'Check whether cancelled tickets were test orders, stockouts, or customer changes.',
        evidence: `${top.posSales} POS sales · ${top.confirmed} confirmed · ${top.cancelled} cancelled`,
        pesoImpact: null,
        safetyTier: 0,
        primaryAction: {
          kind: 'owl_prompt',
          label: 'Inspect staff activity',
          prompt: 'How is my staff doing today? Focus on cancellations.',
        },
        secondaryAction: { kind: 'link', label: 'Open Staff', path: '/staff' },
      })
    }
  }

  // 7. Weekly Growth — Customer Retention (if Customer Hub enabled)
  if (input.flags.customerHubOn && input.permissions.customers && input.weekDashboard.status === 'ok' && input.weekDashboard.data.growth) {
    const { newCustomers, returningCustomers } = input.weekDashboard.data.growth.customers.current
    const totalKnown = newCustomers + returningCustomers
    const returningShare = totalKnown > 0 ? returningCustomers / totalKnown : 1
    if (totalKnown >= 5 && returningShare < 0.25) {
      signals.push({
        id: 'growth-retention',
        window: 'weekly_growth',
        severity: 'opportunity',
        category: 'growth',
        title: 'Grow repeat orders with a win-back nudge',
        summary: `Returning customer share is ${Math.round(returningShare * 100)}% over the current window. Review slipping regulars or launch a stamp reward.`,
        evidence: 'Customer Hub retention signal',
        pesoImpact: null,
        safetyTier: 2,
        primaryAction: {
          kind: 'owl_prompt',
          label: 'Plan win-back with Owl',
          prompt: 'How many regulars are slipping away and what promo should I run?',
        },
        secondaryAction: { kind: 'link', label: 'Open Customers', path: '/customers' },
      })
    }
  }

  return signals
}

function buildHeadline(window: OperatingWindow, signals: readonly BriefSignal[]): { headline: string; subheadline: string } {
  const urgentSignals = signals.filter((s) => s.severity === 'urgent')
  const meta = WINDOW_META[window]
  if (urgentSignals.length > 0) {
    const summaryParts = urgentSignals.slice(0, 2).map((s) => s.title)
    return {
      headline: summaryParts.join(' · '),
      subheadline: meta.focusQuestion,
    }
  }
  if (signals.length > 0) {
    const top = signals[0]
    const extra = signals.length - 1
    return {
      headline: extra > 0 ? `${top.title} · +${formatCount(extra)} more` : top.title,
      subheadline: meta.focusQuestion,
    }
  }
  return {
    headline: 'No alerts in the available data',
    subheadline: meta.focusQuestion,
  }
}

export function synthesizeOperationalBrief(input: BriefSynthesisInput): OperationalBrief {
  const window = resolveOperatingWindow(input.now, input.requestedWindow)
  const ranked = rankSignals(collectSignals(input), window).slice(0, MAX_SIGNALS)
  const tasks: BriefTask[] = ranked.slice(0, MAX_TASKS).map((signal) => ({
    id: `task-${signal.id}`,
    signalId: signal.id,
    title: signal.title,
    detail: signal.summary,
    priority: signal.severity,
    safetyTier: signal.safetyTier,
    action: signal.primaryAction,
  }))

  const { headline, subheadline } = buildHeadline(window, ranked)
  const meta = WINDOW_META[window]

  return {
    storeId: input.store.id,
    storeName: input.store.name,
    window,
    requestedWindow: input.requestedWindow,
    windowLabel: meta.label,
    headline,
    subheadline,
    kpis: buildKpis(input),
    signals: ranked,
    tasks,
    quickPrompts: meta.quickPrompts,
    studioBetaEnabled: false,
    coverage: buildCoverage(input),
    generatedAt: input.now.toISOString(),
    durationMs: Math.max(0, Math.round(input.durationMs)),
  }
}
