import Image from 'next/image'
import type { ReactNode } from 'react'
import type { LoginBranding } from '@/lib/admin-login/login-page'

interface TenantAuthShellProps {
  branding: LoginBranding
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
}

/**
 * The frame every store sign-in screen shares (login, forgot password, choose
 * a new password): the store's own logo and colour, so an owner or cashier
 * can see at a glance that this is their store's page.
 */
export function TenantAuthShell({ branding, title, description, children, footer }: TenantAuthShellProps) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-md">
        <div className="rounded-xl border bg-card p-6 shadow-sm sm:p-8">
          <div className="mb-6 flex flex-col items-center text-center">
            <span
              className="mb-4 flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl text-2xl font-black shadow-sm ring-1 ring-black/5"
              style={{ backgroundColor: branding.accent, color: branding.accentText }}
              data-testid="store-badge"
            >
              {branding.logoUrl ? (
                <Image
                  src={branding.logoUrl}
                  alt={`${branding.storeName} logo`}
                  width={64}
                  height={64}
                  unoptimized
                  className="h-full w-full bg-white object-cover"
                />
              ) : (
                branding.initial
              )}
            </span>
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          </div>
          {children}
        </div>
        {footer && <div className="mt-4 text-center text-sm text-muted-foreground">{footer}</div>}
      </div>
    </main>
  )
}
