import type { ReactNode } from 'react'

/**
 * The plain page the stores link to from a customer app's listing (privacy,
 * support, account deletion). Neutral on purpose: App Review and Google read
 * these, and they must stay readable whatever the store's colours are.
 */
export function AppPageShell({ appName, storeName, title, updated, children }: { appName: string; storeName: string; title: string; updated?: string; children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 text-gray-800 sm:py-14">
      <p className="text-sm font-medium text-gray-500">
        {appName}
        {appName !== storeName ? ` · ${storeName}` : ''}
      </p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight text-gray-900">{title}</h1>
      {updated ? <p className="mt-2 text-sm text-gray-500">Updated {updated}</p> : null}
      <div className="mt-8 space-y-8 text-[15px] leading-relaxed">{children}</div>
    </main>
  )
}

export function AppPageSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
      {children}
    </section>
  )
}

/** A mailto/tel/http link that never runs anything else. */
export function ContactLink({ kind, value }: { kind: 'email' | 'phone'; value: string }) {
  const href = kind === 'email' ? `mailto:${value}` : `tel:${value.replace(/[^\d+]/g, '')}`
  return (
    <a href={href} className="font-medium text-gray-900 underline underline-offset-2">
      {value}
    </a>
  )
}
