import { cookies } from 'next/headers'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { TenantAuthShell } from '@/components/auth/tenant-auth-shell'
import { ResetPasswordForm } from '@/components/auth/reset-password-form'
import { getCachedTenantBySlug } from '@/lib/cache'
import { getRequestCaller } from '@/lib/auth/request-caller'
import { resolveLoginBranding } from '@/lib/admin-login/login-page'
import { isStoreAccountOf } from '@/lib/admin-password-reset/confirm'
import { forgotPasswordPath } from '@/lib/admin-password-reset/policy'
import {
  RECOVERY_MARKER_COOKIE,
  isValidRecoveryMarker,
  recoveryMarkerSecret,
} from '@/lib/admin-password-reset/recovery-marker'

export const dynamic = 'force-dynamic'

export default async function ResetPasswordPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant: tenantSlug } = await params
  const tenant = await getCachedTenantBySlug(tenantSlug)
  if (!tenant) notFound()

  const branding = resolveLoginBranding({ ...tenant, slug: tenantSlug })

  // The form only appears for the browser that just opened a valid link for an account of this store.
  const [{ user, appUser }, cookieStore] = await Promise.all([getRequestCaller(), cookies()])
  const marker = cookieStore.get(RECOVERY_MARKER_COOKIE)?.value
  const allowed =
    !!user &&
    isStoreAccountOf(appUser, tenant.id) &&
    isValidRecoveryMarker(recoveryMarkerSecret(), marker, user.id, Date.now())

  if (!allowed) {
    return (
      <TenantAuthShell
        branding={branding}
        title="This link has expired"
        description="Reset links work once and only for a short time."
      >
        <Link
          href={forgotPasswordPath(tenantSlug)}
          className="block w-full rounded-md px-4 py-2 text-center text-sm font-medium"
          style={{ backgroundColor: branding.accent, color: branding.accentText }}
        >
          Ask for a new link
        </Link>
      </TenantAuthShell>
    )
  }

  return (
    <TenantAuthShell
      branding={branding}
      title="Choose a new password"
      description={user.email ? `For ${user.email}` : undefined}
    >
      <ResetPasswordForm tenantSlug={tenantSlug} accent={branding.accent} accentText={branding.accentText} />
    </TenantAuthShell>
  )
}
