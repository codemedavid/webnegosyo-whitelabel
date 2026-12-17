'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { saveAppMenuRulesAction } from '@/app/actions/app-studio'
import { Panel, SectionHeader } from '@/components/superadmin/ui/primitives'
import {
  alcoholReport,
  readMenuRules,
  setCategoryRule,
  setItemRule,
  type AlcoholReason,
  type AppMenuRules,
  type CategoryEntry,
  type MenuEntry,
} from '@/lib/app-store-listing/alcohol'
import type { AppStudioApp } from '@/lib/app-studio/service'
import { BUTTON, BUTTON_QUIET, FIELD } from './studio-ui'

const REASON_LABEL: Record<AlcoholReason, string> = {
  category: 'In an alcohol section',
  name: 'Name looks like alcohol',
  marked: 'Marked as alcohol',
}

const SMALL = 'rounded-lg border border-white/15 px-2.5 py-1 text-xs font-medium text-white/80 hover:bg-white/[0.06] disabled:opacity-40'

interface MenuTabProps {
  tenantId: string
  app: AppStudioApp
  menu: { items: MenuEntry[]; categories: CategoryEntry[] }
  onSaved: (app: AppStudioApp) => void
  canEdit: boolean
}

/**
 * "Kept out of the app": store apps are rated 4+, so alcohol is never sold in
 * them (the web menu is unchanged). Detection is by name; this tab shows what
 * it hid and lets a superadmin correct it both ways.
 */
export function MenuTab({ tenantId, app, menu, onSaved, canEdit }: MenuTabProps) {
  const router = useRouter()
  const saved = useMemo(() => readMenuRules(app.menu_rules), [app.menu_rules])
  const [rules, setRules] = useState<AppMenuRules>(saved)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [isSaving, start] = useTransition()

  const report = useMemo(() => alcoholReport(menu.items, menu.categories, rules), [menu, rules])
  const hiddenIds = useMemo(() => new Set(report.hidden.map((entry) => entry.id)), [report])
  const isChanged = JSON.stringify(rules) !== JSON.stringify(saved)
  const categoryName = useMemo(() => new Map(menu.categories.map((category) => [category.id, category.name ?? ''])), [menu.categories])

  const change = (next: AppMenuRules) => {
    setRules(next)
    setError(null)
    setNotice(null)
  }

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle.length < 2) return []
    return menu.items.filter((item) => !hiddenIds.has(item.id) && (item.name ?? '').toLowerCase().includes(needle)).slice(0, 8)
  }, [query, menu.items, hiddenIds])

  const save = () =>
    start(async () => {
      const result = await saveAppMenuRulesAction(tenantId, rules)
      if (!result.ok) return setError(result.error)
      onSaved(result.data)
      setNotice('Saved. The app’s menu and checkout follow within a few minutes.')
      router.refresh()
    })

  return (
    <Panel>
      <SectionHeader
        title="Kept out of the app"
        subtitle="Store apps are rated for everyone, so alcohol is never sold in the app. The web menu is unchanged. We spot it by name, so check the list and correct it."
      />
      <div className="mt-5 space-y-6">
        {report.categories.length > 0 ? (
          <section>
            <h3 className="mb-2 text-xs font-medium text-white/60">Sections</h3>
            <ul className="space-y-2">
              {report.categories.map((section) => (
                <li key={section.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm text-white">
                  <span className="min-w-0 flex-1 truncate">{section.name}</span>
                  <span className="text-xs text-white/50">
                    {section.state === 'cleared' ? 'Shown (you said it isn’t alcohol)' : section.state === 'marked' ? 'Hidden (marked by you)' : 'Hidden (name looks like alcohol)'}
                  </span>
                  {canEdit ? (
                    section.state === 'detected' ? (
                      <button type="button" className={SMALL} onClick={() => change(setCategoryRule(rules, section.id, 'notAlcohol'))}>
                        Not alcohol
                      </button>
                    ) : (
                      <button type="button" className={SMALL} onClick={() => change(setCategoryRule(rules, section.id, null))}>
                        Undo
                      </button>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section>
          <h3 className="mb-2 text-xs font-medium text-white/60">Dishes hidden from the app ({report.hidden.length})</h3>
          {report.hidden.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/10 px-3 py-4 text-sm text-white/50">Nothing is hidden. The app sells the whole menu.</p>
          ) : (
            <ul className="space-y-2">
              {report.hidden.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm text-white">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{entry.name}</span>
                    <span className="block text-xs text-white/40">
                      {entry.categoryName ? `${entry.categoryName} · ` : ''}
                      {REASON_LABEL[entry.reason]}
                    </span>
                  </span>
                  {canEdit ? (
                    rules.alcohol.itemIds.includes(entry.id) ? (
                      <button type="button" className={SMALL} onClick={() => change(setItemRule(rules, entry.id, null))}>
                        Undo
                      </button>
                    ) : (
                      <button type="button" className={SMALL} onClick={() => change(setItemRule(rules, entry.id, 'notAlcohol'))}>
                        Not alcohol
                      </button>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {rules.notAlcohol.itemIds.length > 0 ? (
            <p className="mt-2 text-xs text-white/40">
              Shown because you said they aren’t alcohol:{' '}
              {rules.notAlcohol.itemIds.map((id, index) => {
                const item = menu.items.find((entry) => entry.id === id)
                return (
                  <span key={id}>
                    {index > 0 ? ', ' : ''}
                    {item?.name ?? 'a removed dish'}
                    {canEdit ? (
                      <button type="button" className="ml-1 text-sky-300 hover:underline" onClick={() => change(setItemRule(rules, id, null))}>
                        undo
                      </button>
                    ) : null}
                  </span>
                )
              })}
            </p>
          ) : null}
        </section>

        {canEdit ? (
          <section>
            <label htmlFor="mark-alcohol" className="mb-2 block text-xs font-medium text-white/60">
              Missed one? Find a dish and mark it as alcohol
            </label>
            <input id="mark-alcohol" className={FIELD} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Type a dish name" />
            {matches.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {matches.map((item) => (
                  <li key={item.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-white hover:bg-white/[0.04]">
                    <span className="min-w-0 flex-1 truncate">
                      {item.name}
                      {item.categoryId ? <span className="text-xs text-white/40"> · {categoryName.get(item.categoryId)}</span> : null}
                    </span>
                    <button type="button" className={SMALL} onClick={() => change(setItemRule(rules, item.id, 'alcohol'))}>
                      Mark as alcohol
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={BUTTON} onClick={save} disabled={isSaving || !isChanged}>
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
            </button>
            {isChanged ? (
              <button type="button" className={BUTTON_QUIET} onClick={() => change(saved)} disabled={isSaving}>
                Undo changes
              </button>
            ) : null}
            {error ? <p className="text-sm text-red-300">{error}</p> : notice ? <p className="text-sm text-emerald-300">{notice}</p> : null}
          </div>
        ) : null}
      </div>
    </Panel>
  )
}
