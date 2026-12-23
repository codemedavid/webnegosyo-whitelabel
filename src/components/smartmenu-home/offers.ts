// These are setup requests. Existing payment links keep their original checkout terms.
export const offers = [
  {
    id: 'monthly',
    label: 'Monthly',
    months: 1,
    price: 999,
    description: 'Try SmartMenu for a month.',
  },
  {
    id: 'six-month',
    label: '6 months + 1 free',
    months: 7,
    price: 5499,
    description: 'Pay for six months and use it for seven.',
  },
  { id: 'annual', label: 'Annual', months: 12, price: 8499, description: 'Get the lowest monthly rate.' },
] as const

export type Offer = (typeof offers)[number]

export function totalLabel(offer: Offer) {
  const total = '₱' + offer.price.toLocaleString('en-PH')
  return offer.months === 1 ? total + ' per month' : total + ' for ' + offer.months + ' months'
}
