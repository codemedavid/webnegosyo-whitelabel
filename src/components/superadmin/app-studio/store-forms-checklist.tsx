'use client'

import type { ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { Panel, SectionHeader } from '@/components/superadmin/ui/primitives'
import { COLLECTED_DATA, PRIVACY_PRACTICES } from '@/lib/app-store-listing/privacy-facts'
import type { HostedUrls } from './listing-release-tabs'

const yes = (value: boolean) => (value ? 'Yes' : 'No')

function Step({ title, where, href, children }: { title: string; where: string; href: string; children: ReactNode }) {
  return (
    <details className="group rounded-xl border border-white/10 open:bg-white/[0.02]">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 text-sm text-white">
        <span className="min-w-0 flex-1 font-medium">{title}</span>
        <span className="text-xs text-white/40">{where}</span>
      </summary>
      <div className="space-y-3 border-t border-white/10 px-4 py-3 text-sm text-white/80">
        {children}
        <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-sky-300 hover:underline">
          Open the page <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </details>
  )
}

function Answers({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,14rem)_1fr]">
      {rows.map(([question, answer]) => (
        <div key={question} className="contents">
          <dt className="text-white/50">{question}</dt>
          <dd className="text-white">{answer}</dd>
        </div>
      ))}
    </dl>
  )
}

function Url({ value }: { value: string | null | undefined }) {
  return value ? <span className="break-all font-mono text-xs">{value}</span> : <span className="text-amber-300">set the link above first</span>
}

/**
 * The store forms no API can fill, once per app, with the answers written out.
 * Every privacy answer comes from privacy-facts.ts, the same list the hosted
 * privacy page prints.
 */
export function StoreFormsChecklist({ hostedUrls }: { hostedUrls: HostedUrls | null }) {
  return (
    <Panel>
      <SectionHeader title="Once per app: store forms" subtitle="Apple and Google keep these forms out of their APIs. Copy the answers below; each takes a few minutes." />
      <div className="mt-5 space-y-2">
        <Step title="Apple: App Privacy" where="App Store Connect › App Privacy" href="https://appstoreconnect.apple.com/apps">
          <p>
            Privacy policy URL: <Url value={hostedUrls?.privacy} />
          </p>
          <p>“Do you or your third-party partners collect data from this app?” Yes. Then tick these types, and for each answer:</p>
          <Answers
            rows={[
              ['Used for tracking?', yes(PRIVACY_PRACTICES.isUsedForTracking)],
              ['Linked to the user?', yes(PRIVACY_PRACTICES.isLinkedToIdentity)],
              ['Purpose', 'App Functionality (only)'],
            ]}
          />
          <ul className="list-disc space-y-0.5 pl-5">
            {COLLECTED_DATA.map((item) => (
              <li key={item.id}>{item.apple}</li>
            ))}
          </ul>
        </Step>

        <Step title="Google Play: Data safety" where="Play Console › App content" href="https://play.google.com/console">
          <Answers
            rows={[
              ['Collects or shares user data?', 'Yes'],
              ['Encrypted in transit?', yes(PRIVACY_PRACTICES.isEncryptedInTransit)],
              ['Way to request deletion?', 'Yes'],
              ['Delete account URL', <Url key="url" value={hostedUrls?.deleteAccount} />],
            ]}
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-xs">
              <thead className="text-white/50">
                <tr>
                  <th className="py-1 pr-3 font-medium">Data type</th>
                  <th className="py-1 pr-3 font-medium">Shared</th>
                  <th className="py-1 pr-3 font-medium">Optional</th>
                  <th className="py-1 font-medium">Purposes</th>
                </tr>
              </thead>
              <tbody>
                {COLLECTED_DATA.map((item) => (
                  <tr key={item.id} className="border-t border-white/5">
                    <td className="py-1 pr-3 text-white">{item.play.type}</td>
                    <td className="py-1 pr-3">{yes(item.play.isShared)}</td>
                    <td className="py-1 pr-3">{yes(item.isOptional)}</td>
                    <td className="py-1">{item.play.purposes.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-white/50">Collected = yes for every row; processed ephemerally = no; not sold.</p>
        </Step>

        <Step title="Google Play: the rest of App content" where="Play Console › App content" href="https://play.google.com/console">
          <Answers
            rows={[
              ['Privacy policy', <Url key="p" value={hostedUrls?.privacy} />],
              ['App access', 'Some functionality is restricted: give the App Review number as the user name and its code as the password (Identity tab).'],
              ['Ads', 'No ads'],
              ['Content rating', 'Category “All other app types”; every question No (no user chat, no location sharing, no digital purchases, no alcohol or tobacco).'],
              ['Target audience', '18 and over (choosing under 13 brings the Families rules).'],
              ['News app / Government / COVID-19', 'No / No / No'],
              ['Financial features', 'None'],
              ['Health', 'None'],
            ]}
          />
        </Step>

        <Step title="Apple: App Review sign-in" where="App Store Connect › the version › App Review" href="https://appstoreconnect.apple.com/apps">
          <Answers
            rows={[
              ['Sign-in required', 'Yes'],
              ['User name', 'The App Review number (Identity tab)'],
              ['Password', 'Its 6-digit code (Identity tab; issue a new one if you no longer have it)'],
              ['Notes', 'The “Notes for App Review” field above'],
            ]}
          />
        </Step>
      </div>
    </Panel>
  )
}
