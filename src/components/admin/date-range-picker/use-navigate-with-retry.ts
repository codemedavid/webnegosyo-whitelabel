'use client'

import { useCallback, useEffect, useRef, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { browserNavigateDeps, navigateWithRetry } from './navigate-with-retry'

/**
 * `go(href)`: push in a transition, so the check after a pick knows when the
 * page is still loading and waits for it instead of asking a second time.
 */
export function useNavigateWithRetry(): (href: string) => void {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const pendingRef = useRef(false)
  useEffect(() => {
    pendingRef.current = isPending
  }, [isPending])
  return useCallback(
    (href: string) => {
      // isPending is read through a ref: the check runs seconds later, long
      // after this render's value would be stale.
      const push = (target: string) => startTransition(() => router.push(target, { scroll: false }))
      void navigateWithRetry(href, browserNavigateDeps(push, () => pendingRef.current))
    },
    [router],
  )
}
