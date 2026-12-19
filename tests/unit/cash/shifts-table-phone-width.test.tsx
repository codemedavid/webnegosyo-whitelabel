/**
 * On a phone the Shifts table scrolls sideways inside its own box. Its
 * screen-reader-only header is positioned absolutely, so the scroll box has
 * to be the containing block; otherwise the hidden text sits 900px out and
 * widens the whole page, which pushed the date sheet below the screen.
 */
import { render, screen } from '@testing-library/react'
import { ShiftsTable } from '@/components/admin/cash/shifts-table'

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))

describe('ShiftsTable on a phone', () => {
  it('keeps the wide table and its hidden header inside the scroll box', () => {
    render(<ShiftsTable rows={[]} outletNames={{}} showBranch={false} drawerHrefs={{}} />)
    const table = screen.getByRole('table')
    const scrollBox = table.parentElement as HTMLElement
    expect(scrollBox.className).toMatch(/\boverflow-x-auto\b/)
    expect(scrollBox.className).toMatch(/\brelative\b/)
    const hidden = Array.from(table.querySelectorAll('.sr-only'))
    expect(hidden.length).toBeGreaterThan(0)
    for (const node of hidden) expect(scrollBox.contains(node)).toBe(true)
  })
})
