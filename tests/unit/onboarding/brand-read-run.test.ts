/** @jest-environment node */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { OnboardingAssets, StoreOnboarding } from '@/lib/onboarding/repository'
import { newRecord } from '@/lib/brand-kit/record'
import type { LogoSwatches } from '@/lib/brand-kit/swatches'

const readLogoWithAi = jest.fn()
let rowAssets: OnboardingAssets = {}

jest.mock('@/lib/brand-kit/extract-server', () => ({ readLogoWithAi: (...a: unknown[]) => readLogoWithAi(...a) }))
jest.mock('@/lib/menu-import/fetch-image', () => ({ fetchImageAsDataUrl: async (url: string) => `data:${url}` }))
jest.mock('@/lib/onboarding/repository', () => ({
  ...jest.requireActual('@/lib/onboarding/repository'),
  updateOnboardingAssets: async (_c: unknown, _id: string, change: (a: OnboardingAssets) => OnboardingAssets | null) => {
    const next = change(rowAssets)
    if (next) rowAssets = next
    return next
  },
}))

const LOGO_URL = 'https://ik.imagekit.io/x/logo.png'
const LOGO: LogoSwatches = { swatches: [{ hex: '#c0392b', share: 1, l: 0.5, c: 0.17, h: 28 }], backdrop: 'transparent', backdropHex: null, isMonochrome: false }
const READ = { mood: 'bold', altMoods: [], typeStyle: 'display', shape: null, mode: null, primary: 0, secondary: null, accent: null }
const admin = {} as SupabaseClient
const onboarding = (): StoreOnboarding => ({
  id: 'onb-1', checkoutLeadId: 'lead', tenantId: null, status: 'awaiting_details', answers: null,
  assets: rowAssets, steps: {}, summary: null, error: null, attempts: 0, launchRequestedAt: null,
  createdAt: '2026-11-16T00:00:00Z', updatedAt: '2026-11-16T00:00:00Z',
})

beforeEach(() => {
  rowAssets = { logoUrl: LOGO_URL, brandKit: newRecord(LOGO_URL, null, LOGO) }
  readLogoWithAi.mockReset()
  readLogoWithAi.mockResolvedValue(READ)
})

const load = () => import('@/lib/onboarding/brand-read-run')

describe('requestBrandRead', () => {
  it('no logo record = nothing to read', async () => {
    const { requestBrandRead } = await load()
    rowAssets = { logoUrl: LOGO_URL }
    expect(await requestBrandRead(admin, onboarding())).toEqual({ record: null, run: null })
  })

  it('starts one read, a second poll starts nothing, the answer lands', async () => {
    const { requestBrandRead } = await load()
    const first = await requestBrandRead(admin, onboarding(), { storeName: 'Migos', storeType: 'restaurant' })
    expect(first.record?.readState).toBe('pending')
    expect(first.run).not.toBeNull()
    const second = await requestBrandRead(admin, onboarding())
    expect(second.run).toBeNull()
    await first.run?.()
    const third = await requestBrandRead(admin, onboarding())
    expect(third.record?.readState).toBe('done')
    expect(third.record?.read).toEqual(READ)
    expect(readLogoWithAi).toHaveBeenCalledTimes(1)
    expect(readLogoWithAi.mock.calls[0][0]).toMatchObject({ storeName: 'Migos', storeTypeLabel: 'Restaurant', logoImage: `data:${LOGO_URL}`, vibeImage: null })
  })

  it('a read for a replaced logo never lands on the new one', async () => {
    const { requestBrandRead } = await load()
    const first = await requestBrandRead(admin, onboarding())
    const NEW = 'https://ik.imagekit.io/x/logo-2.png'
    rowAssets = { logoUrl: NEW, brandKit: newRecord(NEW, null, LOGO) }
    await first.run?.()
    const record = (rowAssets.brandKit as { readState: string; read: unknown })
    expect(record.readState).toBe('none')
    expect(record.read).toBeNull()
  })

  it('a failed model answer settles as done with no read (rules take over)', async () => {
    const { requestBrandRead } = await load()
    readLogoWithAi.mockResolvedValue(null)
    const first = await requestBrandRead(admin, onboarding())
    await first.run?.()
    expect((rowAssets.brandKit as { readState: string }).readState).toBe('done')
  })

  it('reads per set-up are capped', async () => {
    const { requestBrandRead, MAX_BRAND_READS } = await load()
    rowAssets = { ...rowAssets, brandReadStarts: MAX_BRAND_READS }
    const capped = await requestBrandRead(admin, onboarding())
    expect(capped.run).toBeNull()
    expect(capped.record?.readState).toBe('done')
  })
})
