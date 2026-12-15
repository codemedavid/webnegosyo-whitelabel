/**
 * @jest-environment node
 *
 * The bug: the middleware refused a signed-in account with
 * `/<slug>/login?unauthorized=1`, but the login page only showed its notice for
 * `?error=unauthorized`, so refused staff saw a bare form and no reason. This
 * reads the query the middleware actually writes and checks the page shows it.
 */
import { describe, it, expect } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isUnauthorizedNotice } from '@/lib/admin-login/login-page'

describe('middleware → login page notice', () => {
  const middleware = readFileSync(join(process.cwd(), 'src/middleware.ts'), 'utf8')
  const layout = readFileSync(join(process.cwd(), 'src/app/[tenant]/admin/layout.tsx'), 'utf8')

  it('every query the gates send to the login page turns the notice on', () => {
    const middlewareParams = [...middleware.matchAll(/\/login`, \{ (\w+): '([^']+)' \}/g)].map(([, k, v]) => ({ [k]: v }))
    const layoutParams = [...layout.matchAll(/\/login\?(\w+)=(\w+)/g)].map(([, k, v]) => ({ [k]: v }))
    const refusals = [...middlewareParams, ...layoutParams].filter((p) => !('redirect' in p))
    expect(refusals.length).toBeGreaterThanOrEqual(2)
    for (const params of refusals) expect(isUnauthorizedNotice(params)).toBe(true)
  })
})
