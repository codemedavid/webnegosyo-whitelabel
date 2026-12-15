'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { toast } from 'sonner'
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react'
import { completeAdminPasswordResetAction } from '@/app/actions/admin-password-reset'
import { MIN_ADMIN_PASSWORD_LENGTH, checkNewPassword, newPasswordProblemMessage } from '@/lib/admin-password-reset/policy'

interface ResetPasswordFormProps {
  tenantSlug: string
  accent?: string
  accentText?: string
}

export function ResetPasswordForm({ tenantSlug, accent, accentText }: ResetPasswordFormProps) {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    const problem = checkNewPassword(password, confirmation)
    if (problem) {
      setError(newPasswordProblemMessage(problem))
      return
    }
    setIsLoading(true)
    try {
      const result = await completeAdminPasswordResetAction(tenantSlug, password, confirmation)
      if (!result.success) {
        setError(result.error)
        setIsLoading(false)
        return
      }
      toast.success(result.message)
      router.push(`/${tenantSlug}/admin`)
      router.refresh()
    } catch {
      setError('Something went wrong. Please try again.')
      setIsLoading(false)
    }
  }

  return (
    <>
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="new-password">New password</Label>
          <div className="relative">
            <Input
              id="new-password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={MIN_ADMIN_PASSWORD_LENGTH}
              disabled={isLoading}
              autoComplete="new-password"
              autoFocus
              className="pr-10"
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="h-4 w-4 text-muted-foreground" /> : <Eye className="h-4 w-4 text-muted-foreground" />}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">At least {MIN_ADMIN_PASSWORD_LENGTH} characters.</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm-password">Type it again</Label>
          <Input
            id="confirm-password"
            type={showPassword ? 'text' : 'password'}
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            required
            disabled={isLoading}
            autoComplete="new-password"
          />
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
              Saving…
            </>
          ) : (
            'Save new password'
          )}
        </Button>
      </form>
    </>
  )
}
