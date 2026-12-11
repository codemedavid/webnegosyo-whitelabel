/**
 * The plans stores are actually on (owner, 2026-12-11).
 *
 * A store's bill is stored per store (`tenant_subscriptions.monthly_price_php`,
 * `billing_months`, `cycle_price_php`), so this catalog only names the deals
 * and fills the defaults when the team confirms one. A store's own numbers
 * always win over the catalog: a client who signed up at a promo keeps it.
 *
 * Plan codes are stored (CHECK `tenant_subscriptions_plan_code_check`): never
 * rename one, only add.
 */

import { PLAN_LABELS } from '@/lib/billing/current-bill'

export const PLAN_CODES = [
  'monthly_649',
  'monthly_999',
  'monthly_1499',
  'six_month_full',
  'six_month_installment',
  'custom',
  'free',
] as const

export type PlanCode = (typeof PLAN_CODES)[number]

export interface PlanDefinition {
  code: PlanCode
  /** Shown to the merchant and the team. */
  label: string
  /** One line under the label. */
  description: string
  /** Price of one month, ₱. */
  monthlyPricePhp: number
  /** Months one bill buys. */
  billingMonths: number
  /** Price of one bill, ₱. */
  cyclePricePhp: number
  /** Whether this plan is billed at all. */
  isBilled: boolean
}

export const PLANS: Readonly<Record<PlanCode, PlanDefinition>> = {
  monthly_649: {
    code: 'monthly_649',
    label: PLAN_LABELS.monthly_649,
    description: 'Early-client monthly price',
    monthlyPricePhp: 649,
    billingMonths: 1,
    cyclePricePhp: 649,
    isBilled: true,
  },
  monthly_999: {
    code: 'monthly_999',
    label: PLAN_LABELS.monthly_999,
    description: 'Monthly plan',
    monthlyPricePhp: 999,
    billingMonths: 1,
    cyclePricePhp: 999,
    isBilled: true,
  },
  monthly_1499: {
    code: 'monthly_1499',
    label: PLAN_LABELS.monthly_1499,
    description: 'Monthly plan',
    monthlyPricePhp: 1499,
    billingMonths: 1,
    cyclePricePhp: 1499,
    isBilled: true,
  },
  six_month_full: {
    code: 'six_month_full',
    label: PLAN_LABELS.six_month_full,
    description: '₱5,499 for 6 months',
    monthlyPricePhp: 917,
    billingMonths: 6,
    cyclePricePhp: 5499,
    isBilled: true,
  },
  six_month_installment: {
    code: 'six_month_installment',
    label: PLAN_LABELS.six_month_installment,
    description: '₱999 every month for 6 months',
    monthlyPricePhp: 999,
    billingMonths: 1,
    cyclePricePhp: 999,
    isBilled: true,
  },
  custom: {
    code: 'custom',
    label: PLAN_LABELS.custom,
    description: 'A price agreed with this store',
    monthlyPricePhp: 0,
    billingMonths: 1,
    cyclePricePhp: 0,
    isBilled: true,
  },
  free: {
    code: 'free',
    label: PLAN_LABELS.free,
    description: 'Not billed',
    monthlyPricePhp: 0,
    billingMonths: 1,
    cyclePricePhp: 0,
    isBilled: false,
  },
}

export function isPlanCode(value: unknown): value is PlanCode {
  return typeof value === 'string' && (PLAN_CODES as readonly string[]).includes(value)
}

/** The 6 + 1 free month offer started with the 2026-11-09 re-offer (funnel). */
export const SIX_PLUS_ONE_FROM = '2026-11-09'

export interface LeadPlanInput {
  paymentTerm: string | null | undefined
  amount: number | string | null | undefined
  /** `created_at` of the checkout lead (ISO). */
  createdAt?: string | null
}

export interface PlanTerms {
  planCode: PlanCode
  monthlyPricePhp: number
  billingMonths: number
  cyclePricePhp: number
}

/**
 * The plan a funnel sign-up bought, or null when the lead does not say
 * (the old one-time setup terms: the owner decides those by hand).
 */
export function planForLead(lead: LeadPlanInput): PlanTerms | null {
  const amount = Number(lead.amount)
  const term = lead.paymentTerm ?? ''

  if (term === 'monthly_subscription') {
    if (amount === 649) return termsOf('monthly_649')
    if (amount === 999) return termsOf('monthly_999')
    if (amount === 1499) return termsOf('monthly_1499')
    if (Number.isFinite(amount) && amount > 0) {
      return { planCode: 'custom', monthlyPricePhp: amount, billingMonths: 1, cyclePricePhp: amount }
    }
    return null
  }
  if (term === 'six_month_full') {
    const withBonus = (lead.createdAt ?? '').slice(0, 10) >= SIX_PLUS_ONE_FROM
    const plan = termsOf('six_month_full')
    return withBonus ? { ...plan, billingMonths: 7 } : plan
  }
  if (term === 'six_month_installment') return termsOf('six_month_installment')
  if (term === 'six_month_downpayment') {
    return { planCode: 'custom', monthlyPricePhp: 917, billingMonths: 6, cyclePricePhp: 5499 }
  }
  return null
}

export function termsOf(code: PlanCode): PlanTerms {
  const plan = PLANS[code]
  return {
    planCode: code,
    monthlyPricePhp: plan.monthlyPricePhp,
    billingMonths: plan.billingMonths,
    cyclePricePhp: plan.cyclePricePhp,
  }
}
