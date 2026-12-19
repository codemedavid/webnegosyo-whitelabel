import { fireEvent, render, screen } from '@testing-library/react'
import { TenantLoginForm } from '@/components/auth/tenant-login-form'
import { createClient } from '@/lib/supabase/client'
import { fetchAppUserScope } from '@/lib/queries/fetch-app-user-scope'
import { SEED_ACCOUNTS, SEED_STORES } from '../../seeders/admin-login'

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }))
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }))
jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }))
jest.mock('@/lib/supabase/sign-out', () => ({ signOutThisDevice: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/lib/queries/fetch-app-user-scope', () => ({
  asAppUserQueryClient: (c: unknown) => c,
  fetchAppUserScope: jest.fn(),
}))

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

  it('gives a fresh sign-in from another store the same plain message', async () => {
    const bistroOwner = SEED_ACCOUNTS.bistroOwner
    ;(createClient as jest.Mock).mockReturnValue({
      auth: { signInWithPassword: jest.fn().mockResolvedValue({ data: { user: { id: 'u-bistro' } }, error: null }) },
    })
    ;(fetchAppUserScope as jest.Mock).mockResolvedValue({
      appUser: { role: 'admin', tenant_id: bistroOwner.tenantId, is_owner: true, permissions: null, outlet_id: null },
      error: null,
    })
    render(<TenantLoginForm tenantSlug={slug} tenantId={SEED_STORES.cafe.id} redirect={`/${slug}/admin`} />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: bistroOwner.email } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fake-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }))
    expect(await screen.findByText(/can.t open this store/)).toBeInTheDocument()
    expect(screen.queryByText(/not authorized/i)).not.toBeInTheDocument()
  })
})
