import { redirect, notFound } from 'next/navigation'
import { TenantLoginForm } from '@/components/auth/tenant-login-form'
import { TenantAuthShell } from '@/components/auth/tenant-auth-shell'
import { getCachedTenantBySlug, getCachedCurrentUserRole } from '@/lib/cache'
import {
  isUnauthorizedNotice,
  resolveLoginBranding,
  signedInLoginRedirect,
  type LoginSearchParams,
} from '@/lib/admin-login/login-page'

// Reads the visitor's session to skip the form when they are already signed in.
export const dynamic = 'force-dynamic'

export default async function TenantLoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>
  searchParams: Promise<LoginSearchParams>
}) {
  const { tenant: tenantSlug } = await params
  const search = await searchParams

  const tenant = await getCachedTenantBySlug(tenantSlug)
  if (!tenant) {
    notFound()
  }

  // Already signed in to an account that may open this store: go straight in.
  const appUser = await getCachedCurrentUserRole()
  const goTo = signedInLoginRedirect(appUser, { id: tenant.id, slug: tenantSlug }, search)
  if (goTo) redirect(goTo)

  const branding = resolveLoginBranding({ ...tenant, slug: tenantSlug })

  return (
    <TenantAuthShell
      branding={branding}
      title={`Sign in to ${branding.storeName}`}
      description="Manage your menu, orders and team."
      footer={
        <p>
          Staff: if you can&apos;t sign in, ask your store owner to check your account.
        </p>
      }
    >
      <TenantLoginForm
        tenantSlug={tenantSlug}
        tenantId={tenant.id}
        redirect={search.redirect || `/${tenantSlug}/admin`}
        unauthorized={isUnauthorizedNotice(search)}
        accent={branding.accent}
        accentText={branding.accentText}
      />
    </TenantAuthShell>
  )
}
