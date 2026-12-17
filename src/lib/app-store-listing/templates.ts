/**
 * The store listing every customer app starts from (plan:
 * docs/plans/2026-11-13-customer-app-store-listing-autofill.md). Pure and
 * client-safe: App Studio shows it as the placeholder of each blank field, and
 * the send step uses it for any field left blank, so a store never sends an
 * empty listing.
 *
 * Every sentence is fixed text plus the store's own facts; nothing is invented
 * (no "best", ratings, years, prices or delivery times). English, because store
 * search is English. Limits are Apple's and Google's.
 */

export const LISTING_LIMITS = {
  subtitle: 30,
  promotionalText: 170,
  description: 4000,
  keywords: 100,
  playShortDescription: 80,
  copyright: 200,
  reviewNotes: 4000,
} as const

export interface ListingFacts {
  storeName: string
  city: string | null
  orderModes: { pickup: boolean; delivery: boolean; dineIn: boolean }
  hasLoyalty: boolean
  isMultiBranch: boolean
  /** Dish names the store features (≤3 used). */
  featuredDishes: readonly string[]
  /** Menu section names, for search keywords. */
  categoryNames: readonly string[]
  /** Who owns the copyright: the store's business name, else its name. */
  legalName: string
  supportEmail: string | null
  supportPhone: string | null
  year: number
}

export interface ListingTemplate {
  subtitle: string
  promotionalText: string
  description: string
  keywords: string
  playShortDescription: string
  copyright: string
  reviewNotes: string
}

const clean = (value: string) => value.replace(/\s+/g, ' ').trim()

/** The first candidate that fits; the last one always does. */
function firstFitting(candidates: readonly string[], max: number): string {
  for (const candidate of candidates) {
    const text = clean(candidate)
    if (text.length > 0 && text.length <= max) return text
  }
  return clean(candidates[candidates.length - 1]).slice(0, max).trim()
}

/** "pickup, delivery or dine-in", only what the store offers. */
export function modesPhrase(modes: ListingFacts['orderModes']): string | null {
  const words = [modes.pickup ? 'pickup' : null, modes.delivery ? 'delivery' : null, modes.dineIn ? 'dine-in' : null].filter((word): word is string => word !== null)
  if (words.length === 0) return null
  if (words.length === 1) return words[0]
  return `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`
}

function subtitleFor(facts: ListingFacts): string {
  const { pickup, delivery, dineIn } = facts.orderModes
  return firstFitting(
    [
      facts.hasLoyalty ? 'Order ahead and earn rewards' : '',
      delivery && pickup ? 'Order for delivery or pickup' : '',
      delivery ? 'Order for delivery' : '',
      pickup ? 'Order ahead for pickup' : '',
      dineIn ? 'Order from your table' : '',
      'Order in a few taps',
    ],
    LISTING_LIMITS.subtitle,
  )
}

function promotionalFor(facts: ListingFacts, where: string): string {
  const base = `Order from ${facts.storeName}${where}: browse the menu, place your order and follow it until it's ready.`
  return firstFitting(
    [
      facts.hasLoyalty ? `${base} Collect stamps as you go.` : '',
      base,
      `Order from ${facts.storeName}: browse the menu and follow your order.`,
      'Browse the menu, place your order and follow it until it is ready.',
    ],
    LISTING_LIMITS.promotionalText,
  )
}

function descriptionFor(facts: ListingFacts, where: string): string {
  const modes = modesPhrase(facts.orderModes)
  const intro = `${facts.storeName}'s own app${where}. Browse the menu, order${modes ? ` for ${modes}` : ''} and follow your order until it's ready.`
  const features = [
    'See the whole menu, with sizes and add-ons',
    modes ? `Order for ${modes}` : 'Place your order in a few taps',
    'Follow your order as the store updates it',
    'Sign in with your mobile number: no password to remember',
    facts.isMultiBranch ? 'Choose the branch you are ordering from' : null,
    facts.hasLoyalty ? 'Collect stamps on your orders and claim your rewards' : null,
  ].filter((line): line is string => line !== null)
  const dishes = facts.featuredDishes.map(clean).filter(Boolean).slice(0, 3)
  const contact = [facts.supportEmail, facts.supportPhone].filter((value): value is string => Boolean(value && value.trim()))
  const parts = [
    intro,
    `WHAT YOU CAN DO\n${features.map((line) => `• ${line}`).join('\n')}`,
    dishes.length > 0 ? `ON THE MENU\n${dishes.join(', ')} and the rest of the menu.` : null,
    `QUESTIONS ABOUT AN ORDER?\nContact ${facts.storeName}${contact.length > 0 ? `: ${contact.join(' · ')}` : ' through the app'}.`,
  ].filter((part): part is string => part !== null)
  return parts.join('\n\n').slice(0, LISTING_LIMITS.description)
}

const KEYWORD_WORD = /^[\p{L}\p{N}][\p{L}\p{N} &'’-]{0,24}$/u

/** Comma-separated, no spaces after commas (Apple counts them), ≤100 characters. */
function keywordsFor(facts: ListingFacts): string {
  const nameWords = new Set(facts.storeName.toLowerCase().split(/\s+/))
  const candidates = [
    facts.city,
    ...facts.categoryNames,
    ...facts.featuredDishes,
    'food',
    'order',
    facts.orderModes.delivery ? 'delivery' : null,
    facts.orderModes.pickup ? 'pickup' : null,
    facts.orderModes.dineIn ? 'dine in' : null,
    facts.hasLoyalty ? 'rewards' : null,
    facts.hasLoyalty ? 'loyalty' : null,
    'menu',
  ]
  const chosen: string[] = []
  const seen = new Set<string>()
  for (const raw of candidates) {
    if (!raw) continue
    const word = clean(raw).toLowerCase()
    if (!KEYWORD_WORD.test(word) || seen.has(word) || nameWords.has(word)) continue
    const next = [...chosen, word].join(',')
    if (next.length > LISTING_LIMITS.keywords) continue
    chosen.push(word)
    seen.add(word)
  }
  return chosen.join(',')
}

function playShortFor(facts: ListingFacts, where: string): string {
  const what = facts.hasLoyalty ? 'menu, ordering and rewards' : 'menu and ordering'
  return firstFitting(
    [`Order from ${facts.storeName}${where}: ${what}.`, `Order from ${facts.storeName}: ${what}.`, `Order ahead from ${facts.storeName}.`, 'Browse the menu and order in a few taps.'],
    LISTING_LIMITS.playShortDescription,
  )
}

/** What App Review needs to sign in. The number and code go in the demo-account fields, never here. */
export function reviewNotesFor(facts: Pick<ListingFacts, 'storeName' | 'orderModes'>): string {
  const modes = modesPhrase(facts.orderModes)
  return [
    `This is the ordering app of ${facts.storeName}, a food business in the Philippines.`,
    'To sign in: open the Account tab, tap Join or sign in and enter the demo account user name (a mobile number). On the next screen enter the demo account password (a 6-digit code). No text message is sent for this number.',
    `What to try: browse the menu, open a dish, add it to the cart and go to checkout${modes ? ` (${modes})` : ''}. Placing an order sends it to the store's kitchen.`,
    'Alcohol is never offered in this app.',
  ].join('\n\n')
}

export function listingTemplate(facts: ListingFacts): ListingTemplate {
  const where = facts.city ? ` in ${clean(facts.city)}` : ''
  return {
    subtitle: subtitleFor(facts),
    promotionalText: promotionalFor(facts, where),
    description: descriptionFor(facts, where),
    keywords: keywordsFor(facts),
    playShortDescription: playShortFor(facts, where),
    copyright: `${facts.year} ${clean(facts.legalName) || clean(facts.storeName)}`.slice(0, LISTING_LIMITS.copyright),
    reviewNotes: reviewNotesFor(facts),
  }
}

/**
 * The city from a typed address: "12 Rizal St, Brgy 5, Tuguegarao City, Cagayan"
 * → "Tuguegarao City". Takes the part naming a city, else the second-to-last
 * part before a province/country; null when the address is too short to tell.
 */
export function cityFromAddress(address: string | null | undefined): string | null {
  if (typeof address !== 'string') return null
  const parts = address
    .split(',')
    .map((part) => clean(part).replace(/\b\d{4}\b/g, '').trim())
    .filter((part) => part.length > 1 && !/^(philippines|ph)$/i.test(part))
  const named = parts.find((part) => /\bcity\b|\bmunicipality\b/i.test(part) && !/^(brgy|barangay)\b/i.test(part))
  if (named) return named.replace(/\bmunicipality of\s+/i, '').slice(0, 40)
  if (parts.length < 3) return null
  const guess = parts[parts.length - 2]
  return /\d/.test(guess) || /^(brgy|barangay|purok|sitio)\b/i.test(guess) ? null : guess.slice(0, 40)
}

/** The pieces App Studio already holds, turned into the template's facts. */
export interface ListingFactsInput {
  storeName: string
  /** The store row (footer_business_name / _email / _phone / _address are read). */
  tenant: Readonly<Record<string, unknown>>
  features: { loyalty: boolean; multiBranch: boolean; orderModes: { pickup: boolean; delivery: boolean; dineIn: boolean } }
  catalog: { categories: readonly { name: string }[]; items: readonly { name: string; isFeatured: boolean; isAvailable: boolean }[] }
  year: number
}

const text = (value: unknown) => (typeof value === 'string' ? clean(value) : '')

export function listingFactsFrom(input: ListingFactsInput): ListingFacts {
  const featured = input.catalog.items.filter((item) => item.isFeatured && item.isAvailable).map((item) => item.name)
  return {
    storeName: clean(input.storeName),
    city: cityFromAddress(text(input.tenant.footer_address)),
    orderModes: input.features.orderModes,
    hasLoyalty: input.features.loyalty,
    isMultiBranch: input.features.multiBranch,
    featuredDishes: featured.slice(0, 3),
    categoryNames: input.catalog.categories.map((category) => category.name),
    legalName: text(input.tenant.footer_business_name) || clean(input.storeName),
    supportEmail: text(input.tenant.footer_email) || null,
    supportPhone: text(input.tenant.footer_phone) || null,
    year: input.year,
  }
}
