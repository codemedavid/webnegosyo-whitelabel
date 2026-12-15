/**
 * @jest-environment node
 *
 * The admin-login QA seed must never write to the live project.
 */
jest.mock('../../../scripts/seed/sample-demo-qa-lib', () => ({ serviceClient: jest.fn() }))

import { seedTargetProblem } from '../../../scripts/seed/admin-login-qa'

describe('admin-login QA seed target guard', () => {
  it('allows whitelabel-staging and a local Supabase', () => {
    expect(seedTargetProblem('https://yhfhuyznlogetfvalfpy.supabase.co')).toBeNull()
    expect(seedTargetProblem('http://127.0.0.1:54321')).toBeNull()
    expect(seedTargetProblem('http://localhost:54321')).toBeNull()
  })

  it('refuses the live project, any other project and a missing or broken URL', () => {
    expect(seedTargetProblem('https://tjcmkstsuhqdwkfdrxan.supabase.co')).toMatch(/live/)
    expect(seedTargetProblem('https://someoneelse.supabase.co')).toMatch(/Refusing/)
    expect(seedTargetProblem('https://yhfhuyznlogetfvalfpy.supabase.co.evil.example')).toMatch(/Refusing/)
    expect(seedTargetProblem(undefined)).toMatch(/not set/)
    expect(seedTargetProblem('not a url')).toMatch(/not a URL/)
  })
})
