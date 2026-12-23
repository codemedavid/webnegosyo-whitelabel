import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { SmartMenuHome } from '@/components/smartmenu-home/home'
import { getTenantSlugFromHeaders } from '@/lib/tenant'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const title = 'SmartMenu | AI Manager, online ordering and POS for Filipino food businesses'
const description =
  'Bring Messenger, QR, kiosk and counter orders together. Ask your SmartMenu AI Manager about sales and stock from anywhere. See the demo and compare plans.'

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, type: 'website' },
  robots: { index: true, follow: true },
}

export default async function HomePage() {
  const tenantSlug = await getTenantSlugFromHeaders()
  if (tenantSlug) redirect(`/${tenantSlug}/menu`)

  return <SmartMenuHome />
}
