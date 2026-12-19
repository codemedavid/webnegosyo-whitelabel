/**
 * QA saw a Show tap that didn't change the page. Locally the first pick right
 * after a page opened was sometimes dropped by the router. The picker now
 * checks the address after a pick, asks again, then loads the page outright,
 * and leaves the person alone if they went elsewhere.
 */
import { navigateWithRetry, type NavigateDeps } from '@/components/admin/date-range-picker/navigate-with-retry'

const OLD = '/s/admin/staff/1?tab=drawers'
const NEW = '/s/admin/staff/1?tab=drawers&period=custom&from=2026-12-10&to=2026-12-12'

function fakeDeps(afterPush: (count: number) => string | null) {
  let address = OLD
  let pushes = 0
  const assigned: string[] = []
  const deps: NavigateDeps = {
    push: () => {
      pushes += 1
      const next = afterPush(pushes)
      if (next) address = next
    },
    current: () => address,
    assign: (href) => {
      assigned.push(href)
    },
    wait: async () => {},
  }
  return { deps, assigned, pushes: () => pushes }
}

describe('navigateWithRetry', () => {
  it('does nothing more when the first pick lands', async () => {
    const fake = fakeDeps(() => NEW)
    expect(await navigateWithRetry(NEW, fake.deps)).toBe('pushed')
    expect(fake.pushes()).toBe(1)
    expect(fake.assigned).toEqual([])
  })

  it('asks again when the first pick was dropped', async () => {
    const fake = fakeDeps((count) => (count === 2 ? NEW : null))
    expect(await navigateWithRetry(NEW, fake.deps)).toBe('retried')
    expect(fake.pushes()).toBe(2)
    expect(fake.assigned).toEqual([])
  })

  it('loads the page outright when both picks were dropped', async () => {
    const fake = fakeDeps(() => null)
    expect(await navigateWithRetry(NEW, fake.deps)).toBe('reloaded')
    expect(fake.assigned).toEqual([NEW])
  })

  it('leaves the person alone if they went somewhere else meanwhile', async () => {
    const fake = fakeDeps(() => '/s/admin/orders')
    expect(await navigateWithRetry(NEW, fake.deps)).toBe('left')
    expect(fake.pushes()).toBe(1)
    expect(fake.assigned).toEqual([])
  })
})

describe('sameAddress', () => {
  it('ignores the order and escaping of the query', async () => {
    const { sameAddress } = await import('@/components/admin/date-range-picker/navigate-with-retry')
    expect(sameAddress('/r?period=custom&from=2026-12-01&to=2026-12-03', '/r?to=2026-12-03&period=custom&from=2026-12-01')).toBe(true)
    expect(sameAddress('/r?q=a%20b', '/r?q=a+b')).toBe(true)
    expect(sameAddress('/r?period=today', '/r?period=yesterday')).toBe(false)
    expect(sameAddress('/r?period=today', '/s?period=today')).toBe(false)
  })

  it('a pick whose address only differs in order counts as landed', async () => {
    const fake = fakeDeps(() => '/s/admin/staff/1?period=custom&from=2026-12-10&to=2026-12-12&tab=drawers')
    expect(await navigateWithRetry(NEW, fake.deps)).toBe('pushed')
    expect(fake.pushes()).toBe(1)
  })
})

describe('a slow page is waited for, not asked for twice (Security, PR 187)', () => {
  it('does not push again while the page is still loading', async () => {
    let loading = true
    let checks = 0
    const fake = fakeDeps((count) => (count === 1 ? null : NEW))
    const deps: NavigateDeps = {
      ...fake.deps,
      isLoading: () => loading,
      wait: async () => {
        checks += 1
        if (checks === 4) loading = false
      },
    }
    // The page lands once loading ends.
    const original = deps.current
    deps.current = () => (loading ? original() : NEW)
    expect(await navigateWithRetry(NEW, deps)).toBe('pushed')
    expect(fake.pushes()).toBe(1)
  })

  it('asks again after a load that ended without changing the page', async () => {
    let loading = true
    let waits = 0
    const fake = fakeDeps((count) => (count === 2 ? NEW : null))
    const deps: NavigateDeps = { ...fake.deps, isLoading: () => loading, wait: async () => { waits += 1; if (waits === 3) loading = false } }
    expect(await navigateWithRetry(NEW, deps)).toBe('retried')
    expect(fake.pushes()).toBe(2)
  })

  it('stops waiting on a load that never ends and asks again', async () => {
    const fake = fakeDeps((count) => (count === 2 ? NEW : null))
    const deps: NavigateDeps = { ...fake.deps, isLoading: () => true }
    expect(await navigateWithRetry(NEW, deps)).toBe('retried')
  })
})
