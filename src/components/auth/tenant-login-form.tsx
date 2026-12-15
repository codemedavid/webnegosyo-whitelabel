'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { createClient } from '@/lib/supabase/client'
import { signOutThisDevice } from '@/lib/supabase/sign-out'
import { resolveTenantLoginRedirect } from '@/lib/login-redirect'
import { canAccessStoreAdmin } from '@/lib/platform-staff/permissions'
import { asAppUserQueryClient, fetchAppUserScope } from '@/lib/queries/fetch-app-user-scope'
import { toast } from 'sonner'
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react'
import { forgotPasswordPath } from '@/lib/admin-password-reset/policy'

interface TenantLoginFormProps {
  tenantSlug: string
  tenantId: string
  redirect: string
  unauthorized?: boolean
  /** The store's brand colour for the main button, and the text colour that reads on it. */
  accent?: string
  accentText?: string
}

export function TenantLoginForm({ tenantSlug, tenantId, redirect, unauthorized, accent, accentText }: TenantLoginFormProps) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)

    try {
      const supabase = createClient()

      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      })

      if (signInError) {
        // Sanitize error messages — don't expose internal Supabase details
        if (signInError.message.toLowerCase().includes('invalid login credentials')) {
          setError('Invalid email or password.')
        } else if (signInError.message.toLowerCase().includes('email not confirmed')) {
          setError('Please verify your email address before signing in.')
        } else if (signInError.status === 429) {
          setError('Too many login attempts. Please wait a moment and try again.')
        } else {
          setError('Unable to sign in. Please check your credentials and try again.')
        }
        setIsLoading(false)
        return
      }

      if (!data.user) {
        setError('Login failed. Please try again.')
        setIsLoading(false)
        return
      }

      // Check if user has access to this specific tenant
      const { appUser: userRole, error: roleError } = await fetchAppUserScope(
        asAppUserQueryClient(supabase),
        data.user.id
      )

      if (roleError || !userRole) {
        await signOutThisDevice(supabase)
        setError('You do not have access to this admin panel.')
        setIsLoading(false)
        return
      }

      // Superadmin, an admin of THIS tenant, or platform staff who may open
      // store dashboards (stores.view) — the same gate the admin layout applies.
      const isAuthorized = canAccessStoreAdmin(userRole, tenantId, 'view')

      if (!isAuthorized) {
        await signOutThisDevice(supabase)
        setError('You are not authorized to access this admin panel.')
        setIsLoading(false)
        return
      }

      // Same origin AND inside this tenant, judged on the browser-resolved URL.
      const safeRedirect = resolveTenantLoginRedirect(redirect, tenantSlug, window.location.origin)
      toast.success('Login successful!')
      router.push(safeRedirect)
      router.refresh()
    } catch {
      setError('An unexpected error occurred. Please try again.')
      setIsLoading(false)
    }
  }

  return (
    <>
      {unauthorized && (
        <Alert variant="destructive" className="mb-4">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            The account you are signed in with can&apos;t open this store. Sign in with an account for this store.
          </AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            disabled={isLoading}
            autoComplete="email"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link
              href={forgotPasswordPath(tenantSlug)}
              className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? 'text' : 'password'}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              disabled={isLoading}
              autoComplete="current-password"
              className="pr-10"
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
              onClick={() => setShowPassword(!showPassword)}
              tabIndex={-1}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4 text-muted-foreground" />
              ) : (
                <Eye className="h-4 w-4 text-muted-foreground" />
              )}
            </Button>
          </div>
        </div>

        <Button
          type="submit"
          className="w-full"
          disabled={isLoading}
          style={accent ? { backgroundColor: accent, color: accentText } : undefined}
        >
          {isLoading ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Signing in...
            </>
          ) : (
            'Sign In'
          )}
        </Button>
      </form>
    </>
  )
}

