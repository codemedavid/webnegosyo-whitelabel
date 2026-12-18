/**
 * A date pick must change the page. Right after a page loads, the app's
 * router can drop a navigation now and then (seen on the staff profile and
 * Sales pages when Show was tapped within a second of the page opening): the
 * new dates were fetched but never shown. So after a pick we check the
 * address: if it still shows the old dates, ask once more, then load the page
 * outright. Nothing happens when the person has gone somewhere else meanwhile.
 */

export const NAVIGATION_CHECK_MS = 2500

export interface NavigateDeps {
  push: (href: string) => void
  /** The address now, as path plus query. */
  current: () => string
  /** Loads the page outright. */
  assign: (href: string) => void
  wait: (ms: number) => Promise<void>
}

export async function navigateWithRetry(href: string, deps: NavigateDeps, checkMs = NAVIGATION_CHECK_MS): Promise<'pushed' | 'retried' | 'reloaded' | 'left'> {
  const before = deps.current()
  deps.push(href)
  if (before === href) return 'pushed'
  for (const step of ['retry', 'reload'] as const) {
    await deps.wait(checkMs)
    const now = deps.current()
    if (now === href) return step === 'retry' ? 'pushed' : 'retried'
    if (now !== before) return 'left'
    if (step === 'retry') deps.push(href)
    else deps.assign(href)
  }
  return 'reloaded'
}

/** The browser's own address and timers. */
export function browserNavigateDeps(push: (href: string) => void): NavigateDeps {
  return {
    push,
    current: () => `${window.location.pathname}${window.location.search}`,
    assign: (href) => window.location.assign(href),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }
}
