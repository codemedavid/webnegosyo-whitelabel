/**
 * Count per cashier (JAD 2026-12-19): each row is its own cashier's sales, and
 * the orders no drawer holds (online, and POS orders rung with no drawer open)
 * get their own line at the bottom of the Shifts table.
 */
import { render, screen, within } from '@testing-library/react'
import { ShiftsTable } from '@/components/admin/cash/shifts-table'

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))

describe('ShiftsTable: online and other orders', () => {
  it('shows the orders outside every drawer on their own line', () => {
    render(
      <ShiftsTable
        rows={[]}
        outletNames={{}}
        showBranch={false}
        drawerHrefs={{}}
        showDay
        outside={{ kind: 'ready', netCents: 30000, cashCents: 0, nonCashCents: 30000, receipts: 3 }}
      />,
    )
    const line = screen.getByTestId('cash-shifts-outside')
    expect(within(line).getByRole('rowheader')).toHaveTextContent('Online and other orders')
    expect(line).toHaveTextContent('Not rung in any drawer · 3 orders')
    const cells = within(line).getAllByRole('cell').map((cell) => cell.textContent)
    expect(cells.slice(0, 3)).toEqual(['₱300', '₱0', '₱300'])
  })

  it('says it couldn’t load instead of ₱0', () => {
    render(<ShiftsTable rows={[]} outletNames={{}} showBranch={false} drawerHrefs={{}} outside={{ kind: 'failed', message: 'x' }} />)
    expect(screen.getByTestId('cash-shifts-outside')).toHaveTextContent('Couldn’t load')
  })

  it('has no line when the caller can’t see it', () => {
    render(<ShiftsTable rows={[]} outletNames={{}} showBranch={false} drawerHrefs={{}} outside={null} />)
    expect(screen.queryByTestId('cash-shifts-outside')).toBeNull()
  })
})
