import { cityFromAddress, LISTING_LIMITS, listingTemplate, modesPhrase, type ListingFacts } from '@/lib/app-store-listing/templates'

const facts = (patch: Partial<ListingFacts> = {}): ListingFacts => ({
  storeName: 'Beracah Cafe',
  city: 'Tuguegarao City',
  orderModes: { pickup: true, delivery: true, dineIn: false },
  hasLoyalty: true,
  isMultiBranch: false,
  featuredDishes: ['Spanish Latte', 'Chicken Inasal', 'Ube Cheesecake', 'Halo-halo'],
  categoryNames: ['Coffee', 'Rice Meals', 'Desserts'],
  legalName: 'Beracah Food Services',
  supportEmail: 'hello@example.com',
  supportPhone: null,
  year: 2026,
  ...patch,
})

// Words a template must never put in a store's mouth (same idea as the launch-copy gate).
const CLAIMS = /\b(best|#1|number one|top[-\s]?rated|award|rated|since|fastest|cheapest|guarantee|free|official|minutes?)\b/i

describe('listingTemplate', () => {
  const variants: [string, ListingFacts][] = [
    ['a full store', facts()],
    ['pickup only, no loyalty', facts({ orderModes: { pickup: true, delivery: false, dineIn: false }, hasLoyalty: false })],
    ['dine-in only, no city, no dishes', facts({ orderModes: { pickup: false, delivery: false, dineIn: true }, city: null, featuredDishes: [] })],
    ['nothing on offer', facts({ orderModes: { pickup: false, delivery: false, dineIn: false } })],
    ['a very long name', facts({ storeName: 'The Very Long Name Coffee and Kitchen House of Northern Luzon Branch', city: 'San Jose del Monte City' })],
  ]

  it.each(variants)('stays inside every store limit: %s', (_label, input) => {
    const listing = listingTemplate(input)
    for (const [key, max] of Object.entries(LISTING_LIMITS)) {
      const value = listing[key as keyof typeof listing]
      expect(value.length).toBeGreaterThan(0)
      expect(value.length).toBeLessThanOrEqual(max)
    }
  })

  it.each(variants)('claims nothing it cannot know: %s', (_label, input) => {
    const listing = listingTemplate(input)
    const facts_ = [input.storeName, input.legalName, input.city ?? '', ...input.featuredDishes, ...input.categoryNames].join(' ')
    for (const value of Object.values(listing) as string[]) {
      const withoutFacts = value.split(/\s+/).filter((word: string) => !facts_.includes(word.replace(/[.,:;]$/, ''))).join(' ')
      expect(withoutFacts).not.toMatch(CLAIMS)
    }
    // The only number is the copyright year.
    expect(Object.entries(listing).filter(([key, value]) => key !== 'copyright' && /\d/.test(value.replace(/\d+-digit/g, '')))).toEqual([])
  })

  it('names only the order types the store offers', () => {
    const pickupOnly = listingTemplate(facts({ orderModes: { pickup: true, delivery: false, dineIn: false } }))
    expect(pickupOnly.description).not.toMatch(/delivery|dine-in/i)
    expect(pickupOnly.keywords).not.toContain('delivery')
    expect(listingTemplate(facts()).description).toContain('Order for pickup or delivery')
  })

  it('mentions rewards only for a store with a live stamp card', () => {
    const plain = listingTemplate(facts({ hasLoyalty: false }))
    expect(`${plain.subtitle} ${plain.description} ${plain.keywords} ${plain.playShortDescription}`).not.toMatch(/reward|stamp|loyalty/i)
    expect(listingTemplate(facts()).subtitle).toBe('Order ahead and earn rewards')
  })

  it('lists at most three featured dishes', () => {
    expect(listingTemplate(facts()).description).toContain('Spanish Latte, Chicken Inasal, Ube Cheesecake and the rest of the menu.')
  })

  it('writes keywords Apple counts right: no spaces after commas, no store-name words, no repeats', () => {
    const { keywords } = listingTemplate(facts({ categoryNames: ['Coffee', 'coffee', 'Cafe Specials'] }))
    expect(keywords).not.toMatch(/,\s/)
    expect(keywords.split(',')).not.toContain('cafe')
    expect(new Set(keywords.split(',')).size).toBe(keywords.split(',').length)
    expect(keywords.startsWith('tuguegarao city,coffee')).toBe(true)
  })

  it('copyright = year + legal name, falling back to the store name', () => {
    expect(listingTemplate(facts()).copyright).toBe('2026 Beracah Food Services')
    expect(listingTemplate(facts({ legalName: '  ' })).copyright).toBe('2026 Beracah Cafe')
  })

  it('review notes explain the demo sign-in without carrying the number or code', () => {
    const { reviewNotes } = listingTemplate(facts())
    expect(reviewNotes).toContain('Join or sign in')
    expect(reviewNotes).not.toMatch(/\+?63\d|\b\d{6}\b/)
    expect(reviewNotes).toContain('Alcohol is never offered')
  })
})

describe('modesPhrase', () => {
  it('joins only what is on offer', () => {
    expect(modesPhrase({ pickup: true, delivery: true, dineIn: true })).toBe('pickup, delivery or dine-in')
    expect(modesPhrase({ pickup: false, delivery: true, dineIn: false })).toBe('delivery')
    expect(modesPhrase({ pickup: false, delivery: false, dineIn: false })).toBeNull()
  })
})

describe('cityFromAddress', () => {
  it.each([
    ['12 Rizal St, Brgy Centro 5, Tuguegarao City, Cagayan', 'Tuguegarao City'],
    ['Unit 3, 45 Katipunan Ave, Quezon City, Metro Manila 1108, Philippines', 'Quezon City'],
    ['Purok 2, Poblacion, Tagum, Davao del Norte', 'Tagum'],
    ['Brgy. San Isidro, Philippines', null],
    ['', null],
    [null, null],
  ])('%s → %s', (address, city) => {
    expect(cityFromAddress(address)).toBe(city)
  })
})
