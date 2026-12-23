import { renderToStaticMarkup } from 'react-dom/server'

jest.mock('next/navigation', () => ({
  redirect: jest.fn(),
  useRouter: () => ({ push: jest.fn() }),
}))

jest.mock('@/components/smartmenu-home/request-setup', () => ({ requestSetup: jest.fn() }))

jest.mock('@/lib/tenant', () => ({
  getTenantSlugFromHeaders: jest.fn(),
}))

import HomePage from '@/app/page'
import { getTenantSlugFromHeaders } from '@/lib/tenant'

const mockedGetTenantSlugFromHeaders = jest.mocked(getTenantSlugFromHeaders)
const originalMetaPixelId = process.env.NEXT_PUBLIC_META_PIXEL_ID

describe('HomePage meta pixel rendering', () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_META_PIXEL_ID = 'test-pixel-id'
  })

  afterAll(() => {
    process.env.NEXT_PUBLIC_META_PIXEL_ID = originalMetaPixelId
  })

  it('does not inject a page-level Meta Pixel bootstrap', async () => {
    mockedGetTenantSlugFromHeaders.mockResolvedValue(null)

    const page = await HomePage()
    const html = renderToStaticMarkup(page)

    expect(html).toContain('your food business.')
    expect(html).toContain('AI Manager')
    expect(html).toContain('400+')
    expect(html).not.toContain('nag relaunch')
    expect(html).not.toContain('₱1,499')
    expect(html).not.toContain('connect.facebook.net/en_US/fbevents.js')
    expect(html).not.toContain("fbq('init'")
  })
})
