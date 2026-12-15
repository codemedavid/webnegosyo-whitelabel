'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import { requestAdminPasswordResetAction } from '@/app/actions/admin-password-reset'

interface ForgotPasswordFormProps {
  tenantSlug: string
  /** Shown when the person arrived from a reset link that no longer works. */
  linkProblem?: string | null
  accent?: string
  accentText?: string
}

export function ForgotPasswordForm({ tenantSlug, linkProblem, accent, accentText }: ForgotPasswordFormProps) {
  const [email, setEmail] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sentMessage, setSentMessage] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)
    try {
      const result = await requestAdminPasswordResetAction(tenantSlug, email)
      if (result.success) {
        setSentMessage(result.message)
      } else {
        setError(result.error)
      }
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const backToLogin = (
    <Link
      href={`/${tenantSlug}/login`}
      className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
    >
      Back to sign in
    </Link>
  )

  if (sentMessage) {
    return (
      <div className="space-y-4">
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription>{sentMessage}</AlertDescription>
        </Alert>
        <div className="flex items-center justify-between">
          {backToLogin}
          <button
            type="button"
            className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            onClick={() => setSentMessage(null)}
          >
            Use a different email
          </button>
        </div>
      </div>
    )
  }

  return (
    <>
      {linkProblem && (
        <Alert variant="destructive" className="mb-4">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{linkProblem}</AlertDescription>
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
            autoFocus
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
              Sending…
            </>
          ) : (
            'Email me a reset link'
          )}
        </Button>
        <div className="text-center">{backToLogin}</div>
      </form>
    </>
  )
}
