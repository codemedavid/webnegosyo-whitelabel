/**
 * A date pick must change the page. Right after a page loads, the app's
 * router can drop a navigation now and then (seen on the staff profile and
 * Sales pages when Show was tapped within a second of the page opening): the
 * new dates were fetched but never shown. So after a pick we check the
 * address: if it still shows the old dates, ask once more, then load the page
 * outright. Nothing happens when the person has gone somewhere else meanwhile.
 *
 * Every date control that changes the address goes through here: the shared
 * picker's own navigation and the Sales filter bar (dates, branch, Compare).
 */

export const NAVIGATION_CHECK_MS = 2500
/** How long a page that is still loading may take before a pick is asked again anyway. */
export const NAVIGATION_LOADING_MAX_MS = 20000
const LOADING_POLL_MS = 500

export interface NavigateDeps {
  push: (href: string) => void
  /** The address now, as path plus query. */
  current: () => string
  /** Loads the page outright. */
  assign: (href: string) => void
  wait: (ms: number) => Promise<void>
  /**
   * True while the router is still loading the page it was sent to. A slow
   * page is waited for, never asked for twice (Security, PR 187: a retry
   * could repeat a slow load two or three times).
   */
  isLoading?: () => boolean
}

/**
 * Two addresses name the same page when their path and query match, whatever
 * the order of the query's parts or how they are escaped.
 */
export function sameAddress(a: string, b: string): boolean {
  const key = (href: string) => {
    const url = new URL(href, 'http://page.invalid')
    const parts = [...url.searchParams.entries()].sort(([ka, va], [kb, vb]) => (ka === kb ? (va < vb ? -1 : va > vb ? 1 : 0) : ka < kb ? -1 : 1))
    return `${url.pathname}?${new URLSearchParams(parts).toString()}`
  }
  return key(a) === key(b)
}

export async function navigateWithRetry(href: string, deps: NavigateDeps, checkMs = NAVIGATION_CHECK_MS): Promise<'pushed' | 'retried' | 'reloaded' | 'left'> {
  const before = deps.current()
  deps.push(href)
  if (sameAddress(before, href)) return 'pushed'
  for (const step of ['retry', 'reload'] as const) {
    await deps.wait(checkMs)
    for (let waited = 0; deps.isLoading?.() && waited < NAVIGATION_LOADING_MAX_MS; waited += LOADING_POLL_MS) {
      await deps.wait(LOADING_POLL_MS)
    }
    const now = deps.current()
    if (sameAddress(now, href)) return step === 'retry' ? 'pushed' : 'retried'
    if (!sameAddress(now, before)) return 'left'
    if (step === 'retry') deps.push(href)
    else deps.assign(href)
  }
  return 'reloaded'
}

/** The browser's own address and timers. */
export function browserNavigateDeps(push: (href: string) => void, isLoading?: () => boolean): NavigateDeps {
  return {
    push,
    isLoading,
    current: () => `${window.location.pathname}${window.location.search}`,
    assign: (href) => window.location.assign(href),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }
}
