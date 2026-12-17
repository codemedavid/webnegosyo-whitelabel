import 'server-only'

import { notFound } from 'next/navigation'
import { getStoreAppPageInfo, type StoreAppPageInfo } from '@/lib/app-api/tenant-app'
import { getStorefrontTenant } from '@/lib/storefront/storefront-tenant'

/** What every hosted app page shows: the app, the store, and the store's own contact details. */
export interface AppPageContext {
  app: StoreAppPageInfo
  storeName: string
  contact: { email: string | null; phone: string | null; address: string | null }
}

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/
const PHONE = /^[+\d][\d\s()-]{5,24}$/

const trimmed = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null)

/** 404 unless this store has a customer app: the pages exist for the stores' listings. */
export async function loadAppPageContext(slug: string): Promise<AppPageContext> {
  const [{ tenant }, app] = await Promise.all([getStorefrontTenant(slug), getStoreAppPageInfo(slug)])
  if (!tenant || !app || app.tenantId !== tenant.id) notFound()
  const row = tenant as unknown as Record<string, unknown>
  const email = trimmed(row.footer_email, 120)
  const phone = trimmed(row.footer_phone, 30)
  return {
    app,
    storeName: tenant.name,
    contact: {
      email: email && EMAIL.test(email) ? email : null,
      phone: phone && PHONE.test(phone) ? phone : null,
      address: trimmed(row.footer_address, 200),
    },
  }
}

export const APP_PAGE_METADATA = { robots: { index: false, follow: false } } as const
