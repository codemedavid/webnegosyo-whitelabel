/**
 * The branch form's "Different hours for this branch" section: off saves NULL
 * ("Same as store hours"), on saves the week shown — which starts as the
 * store's, so the owner only edits the difference.
 */

import { describe, test, expect, jest } from '@jest/globals'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { OutletForm } from '@/components/admin/outlet-form'
import type { OutletWriteInput } from '@/lib/outlets/outlet-repository'
import type { Outlet } from '@/types/database'

jest.mock('@/components/shared/address-autocomplete', () => ({
  AddressAutocomplete: () => null,
}))
jest.mock('@/components/shared/simple-image-upload', () => ({
  SimpleImageUpload: () => null,
}))

const STORE_WEEK = Object.fromEntries(
  ['0', '1', '2', '3', '4', '5', '6'].map((day) => [day, { closed: false, open: '10:00', close: '20:00' }])
)

function outlet(overrides: Partial<Outlet> = {}): Outlet {
  return {
    id: 'b1', tenant_id: 't1', name: 'BGC', slug: 'bgc', address: null, image_url: null, latitude: null,
    longitude: null, phone: null, operating_hours: null, timezone: null, supports_pickup: true,
    supports_delivery: true, supports_dine_in: false, delivery_radius_km: null, is_active: true,
    sort_order: 0, created_at: '', updated_at: '',
    ...overrides,
  } as Outlet
}

function renderForm(existing: Outlet) {
  const onSubmit = jest.fn<(input: OutletWriteInput) => void>()
  render(
    <OutletForm outlet={existing} isSaving={false} onCancel={() => {}} onSubmit={onSubmit} storeHours={STORE_WEEK} enforcesHours />
  )
  return onSubmit
}

describe('OutletForm opening hours', () => {
  test('a branch on "Same as store hours" saves NULL and shows no week', async () => {
    const onSubmit = renderForm(outlet())

    expect(screen.queryByLabelText('Branch Monday opening time')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save branch' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0].operating_hours).toBeNull()
  })

  test('switching on starts from the store\'s week and saves the edit', async () => {
    const onSubmit = renderForm(outlet())

    fireEvent.click(screen.getByRole('switch', { name: /different hours for this branch/i }))
    const mondayOpen = screen.getByLabelText('Branch Monday opening time') as HTMLInputElement
    expect(mondayOpen.value).toBe('10:00')
    fireEvent.change(mondayOpen, { target: { value: '07:30' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save branch' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const saved = onSubmit.mock.calls[0][0].operating_hours!
    expect(saved['1']).toEqual({ closed: false, open: '07:30', close: '20:00' })
    expect(saved['2']).toEqual({ closed: false, open: '10:00', close: '20:00' })
  })

  test('a branch with its own week opens with it, and switching off goes back to the store', async () => {
    const own = { '1': { closed: true, open: '09:00', close: '17:00' } }
    const onSubmit = renderForm(outlet({ operating_hours: own }))

    expect(screen.getByLabelText('Branch Monday open')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: /different hours for this branch/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Save branch' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0].operating_hours).toBeNull()
  })

  test('an invalid week is refused before saving', async () => {
    const onSubmit = renderForm(outlet())

    fireEvent.click(screen.getByRole('switch', { name: /different hours for this branch/i }))
    fireEvent.change(screen.getByLabelText('Branch Monday closing time'), { target: { value: '10:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save branch' }))

    expect(await screen.findByText('Opening and closing time cannot be the same.')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
