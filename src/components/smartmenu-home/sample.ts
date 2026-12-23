import { formatPeso } from '@/components/funnel/funnel-offer'

// The same sample shift powers the opening preview and interactive walkthrough.
export const tickets = [
  { channel: 'Messenger', qty: 2, item: 'Iced latte', amount: 300, milk: 400 },
  { channel: 'Online store', qty: 1, item: 'Tapsilog', amount: 180, milk: 0 },
  { channel: 'QR code', qty: 2, item: 'Ube cake', amount: 260, milk: 0 },
  { channel: 'Kiosk', qty: 1, item: 'Iced latte', amount: 150, milk: 200 },
  { channel: 'Counter POS', qty: 1, item: 'Chicken pasta', amount: 190, milk: 0 },
]

const weeklySales = [
  { name: 'Iced latte', sold: 128 },
  { name: 'Tapsilog', sold: 95 },
  { name: 'Ube cake', sold: 74 },
]
const batchTotal = tickets.reduce((sum, ticket) => sum + ticket.amount, 0)

export function shift(completed: boolean) {
  const sales = 12480 + (completed ? batchTotal : 0)
  const orders = 52 + (completed ? tickets.length : 0)
  const milk = 600 - (completed ? tickets.reduce((sum, t) => sum + t.milk, 0) : 0)
  return {
    sales: formatPeso(sales),
    batch: formatPeso(batchTotal),
    bestsellers: weeklySales.map(({ name, sold }) => ({
      name,
      sold:
        sold + (completed ? tickets.reduce((total, t) => (t.item === name ? total + t.qty : total), 0) : 0),
    })),
    orders,
    milk,
    change: Math.round((sales / 10400 - 1) * 100),
    average: formatPeso(Math.round((sales / orders) * 100) / 100),
  }
}

export const salesQuestion = 'Magkano na ang benta natin today?'
export const support = 'https://m.me/WebNegosyoOfficial'
