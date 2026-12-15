import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { TenantLoginForm } from '@/components/auth/tenant-login-form'
import { ForgotPasswordForm } from '@/components/auth/forgot-password-form'
import { SEED_STORES } from '../../seeders/admin-login'

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }))
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }))
jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }))

const mockRequestReset = jest.fn()
jest.mock('@/app/actions/admin-password-reset', () => ({
  requestAdminPasswordResetAction: (...args: unknown[]) => mockRequestReset(...args),
}))

const slug = SEED_STORES.cafe.slug

describe('TenantLoginForm', () => {
  it('has a Forgot password? link to this store’s reset page', () => {
    render(<TenantLoginForm tenantSlug={slug} tenantId={SEED_STORES.cafe.id} redirect={`/${slug}/admin`} />)
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', `/${slug}/login/forgot`)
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

describe('ForgotPasswordForm', () => {
  beforeEach(() => mockRequestReset.mockReset())

  it('sends the email for this store and shows the same neutral message the server returns', async () => {
    mockRequestReset.mockResolvedValue({ success: true, message: 'If that email belongs to an account for this store, a reset link is on its way.' })
    render(<ForgotPasswordForm tenantSlug={slug} />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner+cafe@webnegosyo.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Email me a reset link' }))
    await waitFor(() => expect(screen.getByText(/a reset link is on its way/)).toBeInTheDocument())
    expect(mockRequestReset).toHaveBeenCalledWith(slug, 'owner+cafe@webnegosyo.test')
  })

  it('shows a rate-limit error and keeps the form', async () => {
    mockRequestReset.mockResolvedValue({ success: false, error: 'Too many reset requests. Please wait 5 minute(s) and try again.' })
    render(<ForgotPasswordForm tenantSlug={slug} />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner+cafe@webnegosyo.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Email me a reset link' }))
    await waitFor(() => expect(screen.getByText(/Too many reset requests/)).toBeInTheDocument())
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
  })

  it('tells someone with a dead link to ask for a new one', () => {
    render(<ForgotPasswordForm tenantSlug={slug} linkProblem="That reset link has expired or was already used. Ask for a new one below." />)
    expect(screen.getByText(/expired or was already used/)).toBeInTheDocument()
  })
})
