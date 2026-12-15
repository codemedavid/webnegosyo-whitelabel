import { notFound } from 'next/navigation'
import { TenantAuthShell } from '@/components/auth/tenant-auth-shell'
import { ForgotPasswordForm } from '@/components/auth/forgot-password-form'
import { getCachedTenantBySlug } from '@/lib/cache'
import { resolveLoginBranding } from '@/lib/admin-login/login-page'
import { resetLinkProblemMessage } from '@/lib/admin-password-reset/confirm'

export default async function ForgotPasswordPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>
  searchParams: Promise<{ link?: string }>
}) {
  const { tenant: tenantSlug } = await params
  const { link } = await searchParams

  const tenant = await getCachedTenantBySlug(tenantSlug)
  if (!tenant) notFound()

  const branding = resolveLoginBranding({ ...tenant, slug: tenantSlug })

  return (
    <TenantAuthShell
      branding={branding}
      title="Reset your password"
      description={`Enter the email you use to sign in to ${branding.storeName}. We'll email you a link to choose a new password.`}
      footer={<p>Staff: your store owner can also set a new password for you from Team settings.</p>}
    >
      <ForgotPasswordForm
        tenantSlug={tenantSlug}
        linkProblem={resetLinkProblemMessage(link)}
        accent={branding.accent}
        accentText={branding.accentText}
      />
    </TenantAuthShell>
  )
}
