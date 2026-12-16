import { render, screen } from '@testing-library/react'
import { TenantLoginForm } from '@/components/auth/tenant-login-form'
import { SEED_STORES } from '../../seeders/admin-login'

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }))
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }))
jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }))

const slug = SEED_STORES.cafe.slug

describe('TenantLoginForm', () => {
  it('offers no Forgot password? link in this release', () => {
    render(<TenantLoginForm tenantSlug={slug} tenantId={SEED_STORES.cafe.id} redirect={`/${slug}/admin`} />)
    expect(screen.queryByRole('link', { name: /forgot password/i })).not.toBeInTheDocument()
  })

  it('paints the sign-in button in the store’s colour', () => {
    render(
      <TenantLoginForm tenantSlug={slug} tenantId={SEED_STORES.cafe.id} redirect={`/${slug}/admin`} accent="#e4572e" accentText="#ffffff" />,
    )
    expect(screen.getByRole('button', { name: 'Sign In' })).toHaveStyle({ backgroundColor: '#e4572e', color: '#ffffff' })
  })

  it('explains a refused account in plain words', () => {
    render(<TenantLoginForm tenantSlug={slug} tenantId={SEED_STORES.cafe.id} redirect={`/${slug}/admin`} unauthorized />)
    expect(screen.getByText(/can.t open this store/)).toBeInTheDocument()
  })
})
