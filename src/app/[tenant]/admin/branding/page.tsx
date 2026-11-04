import { redirect } from 'next/navigation'
import { getCachedTenantBySlug } from '@/lib/cache'
import { getCategoriesByTenant, getCurrentUserRole, getMenuItemsByTenant } from '@/lib/admin-service'
import { createClient } from '@/lib/supabase/server'
import { canUseBetaDesigns } from '@/lib/beta-designs'
import { readBetaDesignsEnabled } from '@/lib/beta-designs-server'
import type { Category, MenuItem } from '@/types/database'
import { getProductDetailSettings } from '@/app/actions/product-detail-settings'
import { BrandingStudio } from '@/components/admin/branding-studio/branding-studio'

export const metadata = {
  title: 'Branding Studio',
}

export default async function BrandingStudioPage({
  params,
}: {
  params: Promise<{ tenant: string }>
}) {
  const { tenant: tenantSlug } = await params
  const tenantData = await getCachedTenantBySlug(tenantSlug)

  if (!tenantData) redirect('/')

  // A real item id lets the Product surface preview the live item detail page;
  // the full list feeds the hero featured-product picker.
  // Non-critical: fall back to empty (menu page) if the lookup fails.
  let sampleItemId: string | null = null
  let products: { id: string; name: string }[] = []
  let sampleMenuItem: MenuItem | null = null
  try {
    const items = await getMenuItemsByTenant(tenantData.id)
    sampleItemId = items[0]?.id ?? null
    products = items.map((item) => ({ id: item.id, name: item.name }))
    // The card gallery previews each design on a real dish — ideally one
    // with a photo and a description, so every template has content to show.
    sampleMenuItem =
      items.find((item) => item.image_url && item.description) ??
      items.find((item) => item.image_url) ??
      items[0] ??
      null
  } catch {
    sampleItemId = null
    products = []
  }

  // Categories feed the Menu Layout surface's arrangement panel.
  // Non-critical: fall back to empty (panel shows its empty state) on failure.
  let categories: Category[] = []
  try {
    categories = await getCategoriesByTenant(tenantData.id)
  } catch {
    categories = []
  }

  // Saved product-detail settings seed the Product surface's fields.
  // Non-critical: fall back to null (registry defaults) if the lookup fails.
  const productResult = await getProductDetailSettings(tenantData.id)
  const productSettings = productResult.success ? productResult.data : null

  // Beta designs are offered to superadmins and to stores in the beta. The
  // save action enforces the same rule; this only decides what the picker shows.
  const [userRole, betaDesignsEnabled] = await Promise.all([
    getCurrentUserRole(),
    createClient().then((client) => readBetaDesignsEnabled(client, tenantData.id)),
  ])
  const betaDesignAccess = canUseBetaDesigns({
    isSuperadmin: userRole?.role === 'superadmin',
    betaDesignsEnabled,
  })

  return (
    <BrandingStudio
      tenant={tenantData}
      tenantSlug={tenantSlug}
      sampleItemId={sampleItemId}
      productSettings={productSettings}
      products={products}
      categories={categories}
      sampleMenuItem={sampleMenuItem}
      canUseBetaDesigns={betaDesignAccess}
    />
  )
}
