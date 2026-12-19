import Link from 'next/link'
import { cn } from '@/lib/utils'

export const PROFILE_TABS = ['activity', 'drawers', 'access'] as const
export type ProfileTab = (typeof PROFILE_TABS)[number]

const LABELS: Record<ProfileTab, string> = { activity: 'Activity', drawers: 'Drawers', access: 'Access' }

export function parseProfileTab(value: string | undefined, fallback: ProfileTab): ProfileTab {
  // `shifts` was the old name of the drawers tab.
  if (value === 'shifts') return 'drawers'
  return (PROFILE_TABS as readonly string[]).includes(value ?? '') ? (value as ProfileTab) : fallback
}

/** Activity | Drawers | Access, as links so a tab can be shared. */
export function StaffProfileTabs({ active, hrefs }: { active: ProfileTab; hrefs: Record<ProfileTab, string> }) {
  return (
    <nav aria-label="Staff profile" className="flex gap-1 border-b border-wn-line" data-testid="profile-tabs">
      {PROFILE_TABS.map((tab) => (
        <Link
          key={tab}
          href={hrefs[tab]}
          scroll={false}
          aria-current={tab === active ? 'page' : undefined}
          data-testid={`profile-tab-${tab}`}
          className={cn(
            '-mb-px min-h-11 border-b-2 px-4 py-2.5 text-[14.5px] font-semibold',
            tab === active ? 'border-wn-coral text-wn-ink' : 'border-transparent text-wn-stone hover:text-wn-ink',
          )}
        >
          {LABELS[tab]}
        </Link>
      ))}
    </nav>
  )
}
