/**
 * Receipt photos on recorded subscription payments.
 *
 * The photo is proof a client sent money, so it lives in a PRIVATE bucket and
 * is only ever shown through a short signed link. The phone uploads straight to
 * storage with a one-use signed upload URL (no image through the API body), then
 * names the object when it records the payment; the server checks the name
 * belongs to that client and that the object really exists before saving it.
 */

import { randomUUID } from 'crypto'

export const SUBSCRIPTION_RECEIPT_BUCKET = 'subscription-receipts'
/** How long a signed view link works. */
export const RECEIPT_LINK_TTL_SECONDS = 300

const EXTENSION_BY_TYPE = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const

export type ReceiptContentType = keyof typeof EXTENSION_BY_TYPE

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const RECEIPT_PATH_PATTERN = new RegExp(`^(${UUID})/(${UUID})\\.(jpg|png|webp)$`)

export function isReceiptContentType(value: unknown): value is ReceiptContentType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(EXTENSION_BY_TYPE, value)
}

/** A fresh object path for one client's receipt. */
export function buildReceiptPath(
  tenantId: string,
  contentType: ReceiptContentType,
  id: string = randomUUID()
): string {
  return `${tenantId.toLowerCase()}/${id.toLowerCase()}.${EXTENSION_BY_TYPE[contentType]}`
}

/**
 * Whether `path` is a receipt path for `tenantId`. A path for another client is
 * refused: otherwise one client's payment could point at another's proof.
 */
export function isReceiptPathFor(tenantId: string, path: unknown): path is string {
  if (typeof path !== 'string') return false
  const match = RECEIPT_PATH_PATTERN.exec(path)
  return match !== null && match[1] === tenantId.toLowerCase()
}

/** Splits a path into the folder and file name storage's `list` wants. */
export function splitReceiptPath(path: string): { folder: string; name: string } {
  const slash = path.indexOf('/')
  return { folder: path.slice(0, slash), name: path.slice(slash + 1) }
}
