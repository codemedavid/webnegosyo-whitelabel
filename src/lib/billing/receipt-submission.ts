/**
 * A merchant's "I paid, here is the receipt" (plan 2026-12-11).
 *
 * Pure: the form rules and who may send one. The route does the I/O. A
 * receipt never pays anything by itself; the team checks it within 3 days and
 * approving it writes the ledger through `markPaid`.
 */

import { z } from 'zod'

export const SUBSCRIPTION_RECEIPT_BUCKET = 'subscription-receipts'
export const RECEIPT_REVIEW_DAYS = 3
export const SUBMISSION_METHODS = ['gcash', 'bank', 'other'] as const

export const METHOD_LABELS: Readonly<Record<string, string>> = {
  gcash: 'GCash',
  bank: 'Bank transfer',
  cash: 'Cash',
  other: 'Other',
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

export const receiptSubmissionSchema = z.object({
  tenantId: z.string().uuid(),
  amountPhp: z.coerce
    .number()
    .finite()
    .positive('Enter the amount you sent.')
    .max(100000, 'That amount looks too high. Check it and try again.')
    .transform((value) => Math.round(value * 100) / 100),
  method: z.enum(SUBMISSION_METHODS),
  reference: z
    .string()
    .trim()
    .min(4, 'Enter the reference number from your receipt.')
    .max(64, 'That reference number is too long.'),
  paidOn: z.string().regex(DAY_KEY, 'Pick the date you paid.'),
  note: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((value) => (value ? value : null)),
})

export type ReceiptSubmission = z.infer<typeof receiptSubmissionSchema>

export interface PayingAccount {
  role: string | null
  tenant_id: string | null
  is_owner: boolean | null
  outlet_id: string | null
}

/**
 * The owner or a store-wide admin of THIS store (the same people the RLS read
 * policy lets see receipts). A branch-locked account manages a branch, not the
 * store's bill.
 */
export function mayPayForStore(account: PayingAccount | null | undefined, tenantId: string): boolean {
  if (!account || account.role !== 'admin' || account.tenant_id !== tenantId) return false
  return account.is_owner === true || account.outlet_id === null
}

/** A paid-on date may not be in the future, nor older than 120 days. */
export function paidOnProblem(paidOn: string, todayKey: string): string | null {
  if (paidOn > todayKey) return 'The payment date can’t be in the future.'
  const oldest = new Date(Date.parse(`${todayKey}T00:00:00.000Z`) - 120 * 86_400_000).toISOString().slice(0, 10)
  if (paidOn < oldest) return 'That payment is too old to send here. Message us instead.'
  return null
}

/** `<tenant>/<submission>.<ext>` — the table's CHECK re-validates it. */
export function receiptObjectPath(tenantId: string, submissionId: string, extension: string): string {
  return `${tenantId.toLowerCase()}/${submissionId.toLowerCase()}.${extension}`
}

/** Postgres unique violation on the live reference number. */
export function isDuplicateReference(error: { code?: string | null; message?: string | null } | null): boolean {
  return Boolean(error && error.code === '23505')
}
