export type OperatingWindow = 'pre_open' | 'mid_service' | 'slow_afternoon' | 'day_close' | 'weekly_growth'

export type BriefWindowParam = 'auto' | OperatingWindow

export type SignalSeverity = 'urgent' | 'watch' | 'opportunity'

/**
 * 0 = Read / navigate / explain (no store mutation)
 * 1 = Reversible draft / studio creation (no live diner impact yet)
 * 2 = Confirmation-gated mutation via `assistant_actions` (Owl Confirm card)
 */
export type ActionSafetyTier = 0 | 1 | 2

export type BriefCategory = 'orders' | 'sales' | 'inventory' | 'growth' | 'staff' | 'money'

export type BriefAction =
  | { kind: 'owl_prompt'; label: string; prompt: string }
  | { kind: 'link'; label: string; path: string }

export interface BriefKpi {
  id: string
  label: string
  value: string
  changePct?: number | null
  hint?: string
  tone?: 'neutral' | 'positive' | 'warning' | 'danger'
}

export interface BriefSignal {
  id: string
  window: OperatingWindow
  severity: SignalSeverity
  category: BriefCategory
  title: string
  summary: string
  evidence: string
  pesoImpact?: number | null
  safetyTier: ActionSafetyTier
  primaryAction: BriefAction
  secondaryAction?: BriefAction
}

export interface BriefTask {
  id: string
  signalId: string
  title: string
  detail: string
  priority: SignalSeverity
  safetyTier: ActionSafetyTier
  action: BriefAction
}

export interface BriefCoverage {
  activeModules: string[]
  disabledModules: string[]
  missingDataNotes: string[]
}

export interface OperationalBrief {
  storeId: string
  storeName: string
  window: OperatingWindow
  requestedWindow: BriefWindowParam
  windowLabel: string
  headline: string
  subheadline: string
  kpis: BriefKpi[]
  signals: BriefSignal[]
  tasks: BriefTask[]
  quickPrompts: Array<{ label: string; prompt: string }>
  studioBetaEnabled: boolean
  coverage: BriefCoverage
  generatedAt: string
  durationMs: number
}
