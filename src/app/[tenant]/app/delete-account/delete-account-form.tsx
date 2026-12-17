'use client'

import { useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'

type Step = { kind: 'phone' } | { kind: 'code'; challengeId: string } | { kind: 'confirm'; token: string } | { kind: 'done' }

interface Envelope<T> {
  success: boolean
  data: T | null
  error: { code: string; message: string } | null
}

const GENERIC = 'Something went wrong. Please try again.'
const UNAVAILABLE = 'Signing in isn’t available for this store right now. Please email us (below) and we will delete your account.'
const FIELD = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-base text-gray-900 focus:border-gray-900 focus:outline-none'
const PRIMARY = 'inline-flex items-center justify-center gap-2 rounded-lg bg-gray-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50'
const DANGER = 'inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50'

/**
 * Phone → texted code → confirm → deleted. Calls the app's own routes with
 * the store's app id, so the limits, the review number rule and the delete are
 * exactly the app's. The session token lives in memory only, for this one delete.
 */
export function DeleteAccountForm({ applicationId, isPaused }: { applicationId: string; isPaused: boolean }) {
  const [step, setStep] = useState<Step>({ kind: 'phone' })
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  async function call<T>(path: string, init: { method: 'POST' | 'DELETE'; body?: unknown; token?: string }): Promise<T | null> {
    setIsBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/app/v1${path}`, {
        method: init.method,
        headers: {
          'X-App-Id': applicationId,
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        cache: 'no-store',
      })
      const envelope = (await response.json().catch(() => null)) as Envelope<T> | null
      if (!response.ok || !envelope?.success || !envelope.data) {
        // The app's own wording talks about the menu; here the way out is the email below.
        setError(envelope?.error?.code === 'unavailable' ? UNAVAILABLE : (envelope?.error?.message ?? GENERIC))
        return null
      }
      return envelope.data
    } catch {
      setError('We could not reach the server. Check your connection and try again.')
      return null
    } finally {
      setIsBusy(false)
    }
  }

  async function requestCode(event: FormEvent) {
    event.preventDefault()
    const data = await call<{ challengeId: string }>('/auth/otp/request', { method: 'POST', body: { phone } })
    if (data) {
      setCode('')
      setStep({ kind: 'code', challengeId: data.challengeId })
    }
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault()
    if (step.kind !== 'code') return
    const data = await call<{ token: string }>('/auth/otp/verify', { method: 'POST', body: { challengeId: step.challengeId, phone, code } })
    if (data) setStep({ kind: 'confirm', token: data.token })
  }

  async function deleteNow() {
    if (step.kind !== 'confirm') return
    const data = await call<{ deleted: boolean }>('/me', { method: 'DELETE', token: step.token })
    if (data?.deleted) setStep({ kind: 'done' })
  }

  if (isPaused) {
    return <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">This store&apos;s app is paused right now. Please email us (below) and we will delete your account.</p>
  }

  return (
    <div className="space-y-4 rounded-xl border border-gray-200 p-4 sm:p-5">
      {step.kind === 'phone' ? (
        <form onSubmit={requestCode} className="space-y-3">
          <label htmlFor="delete-phone" className="block text-sm font-medium text-gray-900">
            Mobile number
          </label>
          <input
            id="delete-phone"
            className={FIELD}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0917 123 4567"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            required
          />
          <button type="submit" className={PRIMARY} disabled={isBusy || phone.trim().length < 10}>
            {isBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null} Text me a code
          </button>
        </form>
      ) : null}

      {step.kind === 'code' ? (
        <form onSubmit={verifyCode} className="space-y-3">
          <label htmlFor="delete-code" className="block text-sm font-medium text-gray-900">
            The 6-digit code we texted to {phone}
          </label>
          <input
            id="delete-code"
            className={FIELD}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            required
          />
          <div className="flex flex-wrap gap-3">
            <button type="submit" className={PRIMARY} disabled={isBusy || code.length !== 6}>
              {isBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null} Continue
            </button>
            <button type="button" className="text-sm font-medium text-gray-600 underline underline-offset-2" onClick={() => setStep({ kind: 'phone' })} disabled={isBusy}>
              Use another number
            </button>
          </div>
        </form>
      ) : null}

      {step.kind === 'confirm' ? (
        <div className="space-y-3">
          <p className="text-sm text-gray-900">Delete the account for {phone}? This cannot be undone.</p>
          <button type="button" className={DANGER} onClick={() => void deleteNow()} disabled={isBusy}>
            {isBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null} Delete my account
          </button>
        </div>
      ) : null}

      {step.kind === 'done' ? (
        <p role="status" className="text-sm font-medium text-emerald-700">
          Your account is deleted. You are signed out of the app on every phone.
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  )
}
