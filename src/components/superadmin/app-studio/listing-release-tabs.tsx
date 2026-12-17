'use client'

import { useState, useTransition } from 'react'
import { Loader2, Wand2 } from 'lucide-react'
import { saveAppListingAction, saveAppReleaseAction } from '@/app/actions/app-studio'
import { Panel, SectionHeader } from '@/components/superadmin/ui/primitives'
import { APP_STATUSES, LISTING_CATEGORIES, PLAY_TRACKS, appListingInputSchema, appReleaseInputSchema, firstIssue } from '@/lib/app-studio/inputs'
import type { AppStudioApp } from '@/lib/app-studio/service'
import type { ListingTemplate } from '@/lib/app-store-listing/templates'
import { cn } from '@/lib/utils'
import { StoreFormsChecklist } from './store-forms-checklist'
import { BUTTON, BUTTON_QUIET, Counter, Field, FIELD } from './studio-ui'

interface TabProps {
  tenantId: string
  app: AppStudioApp
  onSaved: (app: AppStudioApp) => void
  canEdit: boolean
}

function useSaver() {
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [isSaving, start] = useTransition()
  return { error, setError, notice, setNotice, isSaving, start }
}

function SaveRow({ label, onSave, saver, canEdit }: { label: string; onSave: () => void; saver: ReturnType<typeof useSaver>; canEdit: boolean }) {
  if (!canEdit) return null
  return (
    <div className="flex items-center gap-3">
      <button type="button" className={BUTTON} onClick={onSave} disabled={saver.isSaving}>
        {saver.isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {label}
      </button>
      {saver.error ? <p className="text-sm text-red-300">{saver.error}</p> : saver.notice ? <p className="text-sm text-emerald-300">{saver.notice}</p> : null}
    </div>
  )
}

const CATEGORY_LABEL: Record<(typeof LISTING_CATEGORIES)[number], string> = { food_and_drink: 'Food & Drink', shopping: 'Shopping', lifestyle: 'Lifestyle' }

export interface HostedUrls {
  privacy: string
  support: string
  deleteAccount: string
}

type TextKey = 'subtitle' | 'playShortDescription' | 'promotionalText' | 'description' | 'keywords' | 'copyright' | 'reviewNotes'
type UrlKey = 'supportUrl' | 'privacyUrl' | 'marketingUrl'

export function ListingTab({ tenantId, app, onSaved, canEdit, template, hostedUrls }: TabProps & { template: ListingTemplate; hostedUrls: HostedUrls | null }) {
  const stored = appListingInputSchema.safeParse(app.listing ?? {})
  const [form, setForm] = useState(() => {
    const value = stored.success ? stored.data : appListingInputSchema.parse({})
    return { ...value, supportUrl: value.supportUrl ?? '', privacyUrl: value.privacyUrl ?? '', marketingUrl: value.marketingUrl ?? '' }
  })
  const saver = useSaver()
  const patch = (next: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...next }))
    saver.setError(null)
    saver.setNotice(null)
  }
  const save = () => {
    const parsed = appListingInputSchema.safeParse(form)
    if (!parsed.success) return saver.setError(firstIssue(parsed.error))
    saver.start(async () => {
      const result = await saveAppListingAction(tenantId, parsed.data)
      if (!result.ok) return saver.setError(result.error)
      onSaved(result.data)
      saver.setNotice('Saved. Blank fields send the grey text.')
    })
  }
  const blanks = (Object.keys(template) as TextKey[]).filter((key) => form[key].trim() === '')
  const fillBlanks = () => patch(Object.fromEntries(blanks.map((key) => [key, template[key]])) as Partial<typeof form>)

  const text = (key: TextKey, label: string, max: number, hint: string, rows = 0) => (
    <Field label={label} htmlFor={key} hint={hint}>
      {rows > 0 ? (
        <>
          <textarea id={key} rows={rows} className={FIELD} value={form[key]} placeholder={template[key]} disabled={!canEdit} onChange={(event) => patch({ [key]: event.target.value })} />
          <div className="mt-1 text-right">
            <Counter value={form[key] || template[key]} max={max} />
          </div>
        </>
      ) : (
        <div className="relative">
          <input id={key} className={cn(FIELD, 'pr-20')} value={form[key]} placeholder={template[key]} disabled={!canEdit} onChange={(event) => patch({ [key]: event.target.value })} />
          <span className="absolute right-3 top-2.5">
            <Counter value={form[key] || template[key]} max={max} />
          </span>
        </div>
      )}
    </Field>
  )
  const link = (key: UrlKey, label: string, fallback: string | null, hint?: string) => (
    <Field label={label} htmlFor={key} hint={hint}>
      <input id={key} className={FIELD} value={form[key]} disabled={!canEdit} onChange={(event) => patch({ [key]: event.target.value })} placeholder={fallback ?? 'https://'} />
    </Field>
  )

  return (
    <div className="space-y-4">
      <Panel>
        <SectionHeader
          title="Store listing"
          subtitle="What the App Store and Google Play show. Grey text is the template, written from this store’s menu and settings: leave a field blank to send it, or type your own."
        />
        <div className="mt-5 space-y-4">
          {canEdit && blanks.length > 0 ? (
            <button type="button" className={BUTTON_QUIET} onClick={fillBlanks}>
              <Wand2 className="h-4 w-4" /> Copy the template into the {blanks.length} blank field{blanks.length === 1 ? '' : 's'} to edit
            </button>
          ) : null}
          {text('subtitle', 'App Store subtitle', 30, 'Under the name on the App Store.')}
          {text('playShortDescription', 'Google Play short description', 80, 'Under the name on Google Play.')}
          {text('promotionalText', 'App Store promotional text', 170, 'Top of the description; can change without a new build.')}
          {text('description', 'Description (both stores)', 4000, 'Plain text. No prices, ratings or promises the store can’t keep.', 9)}
          {text('keywords', 'App Store keywords', 100, 'Comma-separated, no spaces. The app name is searched already.')}
          <div className="grid gap-4 sm:grid-cols-2">
            {link('supportUrl', 'Support link', hostedUrls?.support ?? null, 'Blank = the store’s hosted help page.')}
            {link('privacyUrl', 'Privacy policy link', hostedUrls?.privacy ?? null, 'Blank = the store’s hosted privacy page.')}
            {link('marketingUrl', 'Marketing link (optional)', null, 'App Store only. Blank = none.')}
            {text('copyright', 'Copyright', 200, 'App Store. Year + the business name.')}
          </div>
          <Field label="Category" htmlFor="category">
            <select id="category" className={FIELD} value={form.category} disabled={!canEdit} onChange={(event) => patch({ category: event.target.value as typeof form.category })}>
              {LISTING_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {CATEGORY_LABEL[category]}
                </option>
              ))}
            </select>
          </Field>
          {text('reviewNotes', 'Notes for App Review', 4000, 'The review number and code go in Apple’s demo-account fields, never here.', 6)}
          <SaveRow label="Save listing" onSave={save} saver={saver} canEdit={canEdit} />
        </div>
      </Panel>
      <StoreFormsChecklist hostedUrls={hostedUrls} />
    </div>
  )
}

const STATUS_HINT: Record<(typeof APP_STATUSES)[number], string> = {
  draft: 'Being set up. The App Review sign-in works only in this state.',
  live: 'On at least one store. The bundle id and package lock.',
  paused: 'The app opens but says the store is unavailable (e.g. an unpaid subscription). No new build needed.',
}

export function ReleaseTab({ tenantId, app, onSaved, canEdit }: TabProps) {
  const [form, setForm] = useState(() => ({
    status: app.status,
    minVersionIos: app.min_version_ios ?? '',
    latestVersionIos: app.latest_version_ios ?? '',
    minVersionAndroid: app.min_version_android ?? '',
    latestVersionAndroid: app.latest_version_android ?? '',
    appStoreUrl: app.app_store_url ?? '',
    playStoreUrl: app.play_store_url ?? '',
    ascAppId: app.asc_app_id ?? '',
    playTrack: app.play_track,
  }))
  const saver = useSaver()
  const patch = (next: Partial<typeof form>) => {
    setForm((current) => ({ ...current, ...next }))
    saver.setError(null)
    saver.setNotice(null)
  }
  const save = () => {
    const parsed = appReleaseInputSchema.safeParse(form)
    if (!parsed.success) return saver.setError(firstIssue(parsed.error))
    saver.start(async () => {
      const result = await saveAppReleaseAction(tenantId, form)
      if (!result.ok) return saver.setError(result.error)
      onSaved(result.data)
      saver.setNotice('Saved. Phones see it within a few minutes.')
    })
  }
  const input = (key: keyof typeof form, label: string, hint?: string, placeholder?: string) => (
    <Field label={label} htmlFor={`release-${key}`} hint={hint}>
      <input id={`release-${key}`} className={FIELD} value={form[key]} disabled={!canEdit} placeholder={placeholder} onChange={(event) => patch({ [key]: event.target.value })} />
    </Field>
  )

  return (
    <Panel>
      <SectionHeader title="Release" subtitle="Whether the app is live, and which builds may still open it." />
      <div className="mt-5 space-y-5">
        <fieldset>
          <legend className="mb-2 text-xs font-medium text-white/60">Status</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {APP_STATUSES.map((status) => (
              <label key={status} className="flex cursor-pointer gap-2 rounded-xl border border-white/10 p-3 text-sm text-white has-[:checked]:border-white/40 has-[:checked]:bg-white/[0.04]">
                <input type="radio" name="status" value={status} checked={form.status === status} disabled={!canEdit} onChange={() => patch({ status })} className="mt-0.5" />
                <span>
                  <span className="font-medium capitalize">{status}</span>
                  <span className="mt-0.5 block text-xs text-white/50">{STATUS_HINT[status]}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          {input('latestVersionIos', 'iOS latest version', 'Older builds are asked to update.', '1.0.0')}
          {input('minVersionIos', 'iOS minimum version', 'Older builds must update to open.', '1.0.0')}
          {input('latestVersionAndroid', 'Android latest version', 'Older builds are asked to update.', '1.0.0')}
          {input('minVersionAndroid', 'Android minimum version', 'Older builds must update to open.', '1.0.0')}
          {input('appStoreUrl', 'App Store link', undefined, 'https://apps.apple.com/app/id…')}
          {input('playStoreUrl', 'Google Play link', undefined, 'https://play.google.com/store/apps/details?id=…')}
          {input('ascAppId', 'App Store Connect app id', 'The number in the app’s App Store Connect URL.')}
          <Field label="Play track" htmlFor="release-playTrack" hint="Where the next Android build goes.">
            <select id="release-playTrack" className={FIELD} value={form.playTrack} disabled={!canEdit} onChange={(event) => patch({ playTrack: event.target.value as typeof form.playTrack })}>
              {PLAY_TRACKS.map((track) => (
                <option key={track} value={track}>
                  {track}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <SaveRow label="Save release" onSave={save} saver={saver} canEdit={canEdit} />
      </div>
    </Panel>
  )
}
