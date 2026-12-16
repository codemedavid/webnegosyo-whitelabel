import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from 'convex/react'
import { getRealtimeQueueRef } from '../lib/convex-refs'
import { useAuthStore } from '../stores/auth-store'
import { useSyncStore } from '../stores/sync-store'
import { useAutoPrint } from '../hooks/useAutoPrint'
import { playNewOrderChime } from '../lib/chime'
import { OrderCard } from '../components/OrderCard'
import { OrderDetail } from '../components/OrderDetail'
import { SettingsDialog } from '../components/SettingsDialog'
import { PosScreen } from './PosScreen'
import { hasPermission } from '../lib/staff-permissions'
import { resolveBranchScope, scopeQueue } from '../lib/branch-scope'
import type { AppSettings, Order } from '../../../shared/types'

type Queue = Record<'pending' | 'confirmed' | 'preparing' | 'ready', Order[]>

const COLUMNS: Array<{ key: keyof Queue; label: string }> = [
  { key: 'pending', label: 'Pending' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready', label: 'Ready' },
]

interface Toast {
  id: number
  message: string
  isError: boolean
}

export function OrdersScreen(): React.JSX.Element {
  const { tenantName, logout, role, isOwner, permissions, outletId, branchUnknown } = useAuthStore()
  // Restricted staff only see the tabs they were granted. Owners, superadmins,
  // and legacy admins (null permissions) see both.
  const caller = { role, isOwner, permissions }
  const canSeeOrders = hasPermission(caller, 'orders')
  const canSeePos = hasPermission(caller, 'pos')
  const isOnline = useSyncStore((s) => s.isOnline)
  const pendingCount = useSyncStore((s) => s.pendingCount)
  const isSyncing = useSyncStore((s) => s.isSyncing)
  // A branch-only account sees, hears and auto-prints only its own branch's orders.
  const branchScope = useMemo(() => resolveBranchScope({ outletId, role, isOwner }), [outletId, role, isOwner])
  // Ask Convex for the branch itself: it scans 500 orders per column for a
  // branch instead of the 50 newest, so a busy store's other branches cannot
  // crowd this one out. Store-wide accounts send no argument, exactly as before.
  // While the branch is still unknown (old offline cache) the query waits.
  const queueArgs = branchUnknown
    ? 'skip'
    : branchScope.kind === 'branch'
      ? { outletId: branchScope.outletId }
      : {}
  const rawQueue = useQuery(getRealtimeQueueRef, queueArgs) as Queue | undefined
  const queue = useMemo(() => scopeQueue(branchScope, rawQueue), [branchScope, rawQueue])
  const [tab, setTab] = useState<'orders' | 'pos'>(canSeeOrders ? 'orders' : 'pos')
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const toastId = useRef(0)
  const seenPendingIds = useRef<Set<string> | null>(null)

  useEffect(() => {
    void window.api.getSettings().then(setSettings)
  }, [])

  const pushToast = useCallback((message: string, isError = false) => {
    const id = ++toastId.current
    setToasts((prev) => [...prev, { id, message, isError }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5000)
  }, [])

  // Chime on new pending orders (skip the initial snapshot)
  useEffect(() => {
    if (!queue?.pending) return
    const ids = new Set(queue.pending.map((o) => o._id))
    if (seenPendingIds.current) {
      const hasNew = queue.pending.some((o) => !seenPendingIds.current!.has(o._id))
      if (hasNew) {
        playNewOrderChime()
        pushToast('New order received!')
      }
    }
    seenPendingIds.current = ids
  }, [queue?.pending, pushToast])

  const handlePrinted = useCallback(
    (order: Order, ok: boolean, error?: string) => {
      const orderNo = order._id.slice(-6).toUpperCase()
      pushToast(
        ok ? `Receipt printed for order #${orderNo}` : `Auto-print failed for #${orderNo}: ${error}`,
        !ok
      )
    },
    [pushToast]
  )

  useAutoPrint(
    queue?.pending,
    tenantName ?? 'Receipt',
    settings?.autoPrintEnabled ?? false,
    handlePrinted
  )

  return (
    <>
      <div className="topbar">
        <span className="store">{tenantName}</span>
        <span className="live-dot" />
        <span className="live-label">Live</span>
        {!isOnline && <span className="offline-badge">⚠ Offline</span>}
        {pendingCount > 0 && (
          <span className="pending-sync-badge">
            {isSyncing ? 'Syncing…' : `${pendingCount} pending sync`}
          </span>
        )}
        <div className="tab-switch">
          {canSeeOrders && (
            <button
              className={`tab${tab === 'orders' ? ' active' : ''}`}
              onClick={() => setTab('orders')}
            >
              Orders
            </button>
          )}
          {canSeePos && (
            <button className={`tab${tab === 'pos' ? ' active' : ''}`} onClick={() => setTab('pos')}>
              POS
            </button>
          )}
        </div>
        <span className="spacer" />
        <span className={`autoprint-badge${settings?.autoPrintEnabled ? ' on' : ''}`}>
          🖨 Auto-print {settings?.autoPrintEnabled ? 'ON' : 'OFF'}
        </span>
        <button className="btn" onClick={() => setShowSettings(true)}>
          Settings
        </button>
        <button className="btn ghost" onClick={() => void logout()}>
          Sign out
        </button>
      </div>

      {!canSeeOrders && !canSeePos && (
        <div className="center-fill">
          <p>Your account has no POS or orders access for this store.</p>
          <p>Ask the store owner to grant permissions in Settings → Staff.</p>
        </div>
      )}

      {tab === 'pos' && canSeePos && <PosScreen onToast={pushToast} />}

      {tab === 'orders' && canSeeOrders && (
      <div className="board">
        {COLUMNS.map((col) => {
          const orders = queue?.[col.key] ?? []
          return (
            <div className={`column ${col.key}`} key={col.key}>
              <div className="column-head">
                <span>{col.label}</span>
                <span className="count">{orders.length}</span>
              </div>
              <div className="column-body">
                {queue === undefined && <span className="live-label">Loading…</span>}
                {queue !== undefined && orders.length === 0 && (
                  <span className="live-label">No orders</span>
                )}
                {orders.map((order) => (
                  <OrderCard
                    key={order._id}
                    order={order}
                    isSelected={selectedOrderId === order._id}
                    onClick={() => setSelectedOrderId(order._id)}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </div>
      )}

      {tab === 'orders' && selectedOrderId && (
        <OrderDetail
          orderId={selectedOrderId}
          tenantName={tenantName ?? 'Receipt'}
          onClose={() => setSelectedOrderId(null)}
          onToast={pushToast}
        />
      )}

      {showSettings && (
        <SettingsDialog onClose={() => setShowSettings(false)} onSaved={setSettings} />
      )}

      <div className="toasts">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast${toast.isError ? ' error' : ''}`}>
            {toast.message}
          </div>
        ))}
      </div>
    </>
  )
}
