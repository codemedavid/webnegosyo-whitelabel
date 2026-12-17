/**
 * Alcohol is left out of every store app (owner, 2026-11-13): the apps are
 * rated 4+ / Everyone, and a beer on the menu would make that rating false.
 * The web storefront is untouched.
 *
 * Detection is by name, so it can be wrong both ways. App Studio lists what
 * it hid and lets a superadmin correct it (`AppMenuRules`): "not alcohol" for
 * a false alarm (a beer-battered fish, a shrimp cocktail the words missed),
 * "alcohol" for a drink the words don't know.
 *
 * Pure and client-safe: the catalog, the order check and App Studio all use it.
 */
import { z } from 'zod'

const uuidList = z.array(z.string().uuid()).max(500).default([])

export const appMenuRulesSchema = z.object({
  /** Detected as alcohol but are not (shown in the app). */
  notAlcohol: z.object({ categoryIds: uuidList, itemIds: uuidList }).default({ categoryIds: [], itemIds: [] }),
  /** Alcohol the words missed (hidden from the app). */
  alcohol: z.object({ categoryIds: uuidList, itemIds: uuidList }).default({ categoryIds: [], itemIds: [] }),
})

export type AppMenuRules = z.infer<typeof appMenuRulesSchema>

export const NO_MENU_RULES: AppMenuRules = { notAlcohol: { categoryIds: [], itemIds: [] }, alcohol: { categoryIds: [], itemIds: [] } }

/** A stored value that fails the schema reads as "no corrections", never as a crash. */
export function readMenuRules(value: unknown): AppMenuRules {
  const parsed = appMenuRulesSchema.safeParse(value ?? {})
  return parsed.success ? parsed.data : NO_MENU_RULES
}

// Tuned against the real platform menus (2026-11-13): PH bars, sari-sari
// shelves (dishwashing liquid, "Gin Bottle" patis, San Mig Coffee), Korean
// marts (mirin), "Beer Match" pulutan sections and "boozeless" milk-tea bars.

// Words that make a CATEGORY a drinks-with-alcohol section.
const CATEGORY_WORDS =
  /\b(alcohols?|alcoholic|liquors?|spirits|beers?|wines?|cocktails?|booze|inuman|tagay|whiske?ys?|vodkas?|tequill?as?|soju|rhum|sake bar|bar drinks|beer garden|beer towers?|craft beers?)\b/i

// A section that also holds soft drinks ("Water, Soda, Alcohols") is not
// hidden whole: its dishes are judged one by one.
const MIXED_CATEGORY = /\b(water|sodas?|soft\s*drinks?|juices?|coffee|teas?|shakes?|smoothies?|non[-\s]*alcoholic)\b/i

// A section that says it has no alcohol, or that a milk-tea / coffee shop
// would use: "Wintermelon Whiskey" there is a flavour name.
const ALCOHOL_FREE_CATEGORY = /\b(boozeless|non[-\s]*alcoholic|alcohol[-\s]*free|mocktails?|milktails?|milk\s*teas?|milktea|frappes?|frappuccinos?|smoothies?)\b/i

// A food section: kinds of drink there are cooking ("Beer Kare-Kare",
// "Tequila Cream Pasta", "Beef Marsala (Red Wine)"); only brands still count.
const FOOD_CATEGORY =
  /\b(mains?|main\s*course|ulam|pulutan|appeti[sz]ers?|starters?|pizzas?|pastas?|noodles?|rice|meals?|beef|pork|chicken|seafoods?|fish|soups?|salads?|desserts?|cakes?|breads?|pastr(y|ies)|ala\s*carte|party\s*trays?|hot\s*box|sizzl\w*|grill\w*|silog|breakfast|sandwich(es)?|burgers?|frozen\s*goods|condiments?|seasonings?|sauces?|oils?)\b/i
const DRINKS_IN_NAME = /\b(drinks?|beverages?|bar|liquors?|beers?|wines?|cocktails?|spirits)\b/i

// Brand names (Philippine shelves first): alcohol wherever they are listed.
const BRAND_WORDS = [
  'san\\s*mig(uel)?',
  'sanmig',
  'smb',
  'red\\s*horse',
  'pale\\s*pilsen',
  'cerveza\\s*negra',
  'tanduay',
  'emperador',
  'ginebra',
  'gsm',
  'alfonso',
  'fundador',
  'matador',
  'clvb',
  'heineken',
  'corona\\s*(extra|beer)',
  'budweiser',
  'stella\\s*artois',
  'asahi',
  'sapporo',
  'kirin',
  'tiger\\s*beer',
  'smirnoff',
  'absolut',
  'bacardi',
  'jose\\s*cuervo',
  'jack\\s*daniel\'?s?',
  'johnnie\\s*walker',
  '(black|blue|red|double\\s*black)\\s*label',
  'j[aä]germeister',
  'chivas',
  'tanqu?er[ae]y',
  'carlo\\s*rossi',
  'novell?ino',
  'yellow\\s*tail',
  'jinro',
  'chamisul',
  'chum\\s*churum',
]

// Kinds of drink: alcohol unless the section is food (or alcohol-free).
const KIND_WORDS = [
  'beers?',
  'wines?',
  'cocktails?',
  'whiske?ys?',
  'bourbon',
  'vodkas?',
  'tequill?as?',
  'rum',
  'rhum',
  'gin',
  'soju',
  'brandy',
  'liquors?',
  'liqueurs?',
  'amaretto',
  'lambanog',
  'bahalina',
  'sangria',
  'mojitos?',
  'martinis?',
  'negronis?',
  'daiquiris?',
  'pi[nñ]a\\s*coll?adas?',
  'highballs?',
  'moscow\\s*mule',
  'pilsen',
  'lager',
  'stout',
  'ipa',
  'merlot',
  'chardonnay',
  'moscato',
  'cabernet',
  'sauvignon',
  'shiraz',
  'pinot',
  'hard\\s*seltzer',
  'makgeolli',
  'champagne',
  'prosecco',
  'bucket\\s+of\\s+beer',
  'beer\\s+bucket',
]

const wordsRegex = (words: readonly string[]) => new RegExp(words.map((word) => `\\b${word}\\b`).join('|'), 'i')
const BRANDS = wordsRegex(BRAND_WORDS)
const KINDS = wordsRegex(KIND_WORDS)

// Phrases that use those words for something else (removed before matching).
const NOT_ALCOHOL =
  /\b(root\s*beer|ginger\s*(beer|ale)|butter\s*beer|beer[-\s]*(battered|batter|braised|marinated|match(es)?|chow|food|partners?|buddies)|non[-\s]*alcoholic|alcohol[-\s]*free|zero\s*alcohol|virgin|mocktails?|(shrimp|prawn|fruit|seafood|juice|hot\s*dogs?)\s*cocktails?|f\.\s*cocktails?|cocktail\s*(sauce|shrimp|hot\s*dogs?|sausages?|franks?|toothpicks?|picks?)|rum\s*raisin|wine[-\s]*(braised|sauce|reduction|glazed?|vinegar)|in\s+(red|white)\s+wine|coq\s+au\s+vin|cooking\s+wine|margh?erita|gin\s*(bottle|plastic)|san\s*mig(uel)?\s+(super\s+)?coffee)\b|\b0\s*%/gi

// Words that say the item itself has no alcohol, or is not a drink at all.
const ALCOHOL_FREE =
  /\b(non[-\s]*alcoholic|alcohol[-\s]*free|zero\s*alcohol|virgin|mocktails?|boozeless|mirin|paper\s*cups?|toothpicks?|bottle\s*openers?|dishwashing|detergent)\b|\b0\s*%/i

// "Margarita" is also how some menus spell the pizza, so the drink word only
// counts with a drinks word beside it (in the name or the category).
const MARGARITA = /\bmargaritas?\b/i
const DRINK_CONTEXT = /\b(drinks?|beverages?|bar|shots?|on the rocks|frozen|cocktails?|liquors?|inuman|tequill?a|pitchers?|towers?|spirits|wines?)\b/i

/** A category whose name says it holds only alcohol (before any correction). */
export function isAlcoholCategoryName(name: string | null | undefined): boolean {
  if (typeof name !== 'string') return false
  const cleaned = name.replace(NOT_ALCOHOL, ' ')
  if (ALCOHOL_FREE_CATEGORY.test(name) || MIXED_CATEGORY.test(cleaned)) return false
  return CATEGORY_WORDS.test(cleaned)
}

/** An item whose own name says it is an alcoholic drink (before any correction). */
export function isAlcoholItemName(name: string | null | undefined, categoryName: string | null | undefined = null): boolean {
  if (typeof name !== 'string' || ALCOHOL_FREE.test(name)) return false
  const category = typeof categoryName === 'string' ? categoryName : ''
  if (category && ALCOHOL_FREE_CATEGORY.test(category)) return false
  const cleaned = name.replace(NOT_ALCOHOL, ' ')
  const withoutMargarita = cleaned.replace(new RegExp(MARGARITA.source, 'gi'), ' ')
  if (BRANDS.test(withoutMargarita)) return true
  const isFoodSection = category !== '' && FOOD_CATEGORY.test(category) && !DRINKS_IN_NAME.test(category)
  if (isFoodSection) return false
  if (KINDS.test(withoutMargarita)) return true
  if (!MARGARITA.test(cleaned)) return false
  return DRINK_CONTEXT.test(withoutMargarita) || (category !== '' && (DRINK_CONTEXT.test(category) || isAlcoholCategoryName(category)))
}

/** Names come from the database as typed; a missing one is never read as alcohol. */
export interface MenuEntry {
  id: string
  name: string | null | undefined
  categoryId: string | null
}

export interface CategoryEntry {
  id: string
  name: string | null | undefined
}

export type AlcoholReason = 'category' | 'name' | 'marked'

/**
 * Why an item is kept out of the app, or null when it is sold there. The
 * superadmin's corrections win over detection; an item's own correction wins
 * over its category's.
 */
export function alcoholReason(item: MenuEntry, category: CategoryEntry | null, rules: AppMenuRules): AlcoholReason | null {
  if (rules.notAlcohol.itemIds.includes(item.id)) return null
  if (rules.alcohol.itemIds.includes(item.id)) return 'marked'
  if (category && rules.alcohol.categoryIds.includes(category.id)) return 'marked'
  const categoryCleared = category !== null && rules.notAlcohol.categoryIds.includes(category.id)
  if (category && !categoryCleared && isAlcoholCategoryName(category.name)) return 'category'
  return isAlcoholItemName(item.name, category?.name ?? null) ? 'name' : null
}

/** The ids of every item kept out of the app. */
export function alcoholItemIds(items: readonly MenuEntry[], categories: readonly CategoryEntry[], rules: AppMenuRules): Set<string> {
  const byId = new Map(categories.map((category) => [category.id, category]))
  const hidden = new Set<string>()
  for (const item of items) {
    if (alcoholReason(item, item.categoryId ? (byId.get(item.categoryId) ?? null) : null, rules)) hidden.add(item.id)
  }
  return hidden
}

export interface HiddenEntry {
  id: string
  name: string
  categoryId: string | null
  categoryName: string | null
  reason: AlcoholReason
}

export interface AlcoholReport {
  /** Every dish kept out of the app, in menu order. */
  hidden: HiddenEntry[]
  /** Sections kept out (by name or marked), and sections a superadmin cleared. */
  categories: { id: string; name: string; state: 'detected' | 'marked' | 'cleared' }[]
}

/** What App Studio shows: what is hidden, why, and which sections are involved. */
export function alcoholReport(items: readonly MenuEntry[], categories: readonly CategoryEntry[], rules: AppMenuRules): AlcoholReport {
  const byId = new Map(categories.map((category) => [category.id, category]))
  const hidden: HiddenEntry[] = []
  for (const item of items) {
    const category = item.categoryId ? (byId.get(item.categoryId) ?? null) : null
    const reason = alcoholReason(item, category, rules)
    if (reason) hidden.push({ id: item.id, name: item.name ?? '', categoryId: item.categoryId, categoryName: category?.name ?? null, reason })
  }
  const sections: AlcoholReport['categories'] = []
  for (const category of categories) {
    const name = category.name ?? ''
    if (rules.alcohol.categoryIds.includes(category.id)) sections.push({ id: category.id, name, state: 'marked' })
    else if (rules.notAlcohol.categoryIds.includes(category.id)) sections.push({ id: category.id, name, state: 'cleared' })
    else if (isAlcoholCategoryName(name)) sections.push({ id: category.id, name, state: 'detected' })
  }
  return { hidden, categories: sections }
}

export type RuleChoice = 'alcohol' | 'notAlcohol' | null

function choose(rules: AppMenuRules, key: 'itemIds' | 'categoryIds', id: string, choice: RuleChoice): AppMenuRules {
  const drop = (ids: string[]) => ids.filter((value) => value !== id)
  const next: AppMenuRules = {
    notAlcohol: { ...rules.notAlcohol, [key]: drop(rules.notAlcohol[key]) },
    alcohol: { ...rules.alcohol, [key]: drop(rules.alcohol[key]) },
  }
  if (choice) next[choice] = { ...next[choice], [key]: [...next[choice][key], id] }
  return next
}

/** One dish's correction (null = back to detection). A dish is never in both lists. */
export const setItemRule = (rules: AppMenuRules, itemId: string, choice: RuleChoice) => choose(rules, 'itemIds', itemId, choice)

/** One section's correction (null = back to detection). */
export const setCategoryRule = (rules: AppMenuRules, categoryId: string, choice: RuleChoice) => choose(rules, 'categoryIds', categoryId, choice)
