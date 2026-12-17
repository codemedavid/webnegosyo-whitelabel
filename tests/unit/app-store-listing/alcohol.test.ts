import { alcoholItemIds, alcoholReason, alcoholReport, isAlcoholCategoryName, isAlcoholItemName, NO_MENU_RULES, readMenuRules, setCategoryRule, setItemRule, type AppMenuRules } from '@/lib/app-store-listing/alcohol'

const CAT = '00000000-0000-4000-8000-0000000000c1'
const ITEM = '00000000-0000-4000-8000-0000000000a1'

describe('alcohol detection (store apps are rated 4+)', () => {
  it.each([
    'San Mig Light',
    'San Miguel Pale Pilsen',
    'Red Horse 500ml',
    'Tanduay Ice',
    'Emperador Light',
    'Bucket of Beer (6)',
    'Soju - Strawberry',
    'Jinro Chamisul',
    'House Red Wine (glass)',
    'Mojito',
    'Gin Tonic',
    'Whisky Sour',
    'Heineken',
    'Craft IPA',
    'Frozen Margarita',
    'Piña Colada',
  ])('hides %s', (name) => {
    expect(isAlcoholItemName(name)).toBe(true)
  })

  it.each([
    'Root Beer Float',
    'Ginger Ale',
    'Beer-battered Fish and Chips',
    'Shrimp Cocktail',
    'Fruit Cocktail Salad',
    'Virgin Mojito',
    'Rum Raisin Ice Cream',
    'Beef in Red Wine',
    'Pizza Margherita',
    'Margarita Pizza',
    'Ginger Tea',
    'Ginataang Gulay',
    'Ginisang Monggo',
    'Sake Salmon Bowl? no',
    'Calamansi Juice',
    'Iced Americano',
    'Non-alcoholic Beer',
    'Strawberry Mocktail',
  ])('keeps %s', (name) => {
    expect(isAlcoholItemName(name)).toBe(false)
  })

  it('counts "Margarita" only with a drinks word in the name or the category', () => {
    expect(isAlcoholItemName('Margarita', 'Pizza')).toBe(false)
    expect(isAlcoholItemName('Margarita', 'Bar Drinks')).toBe(true)
    expect(isAlcoholItemName('Margarita', 'Cocktails')).toBe(true)
  })

  it.each(['Beers', 'Wines & Spirits', 'Cocktails', 'Alcoholic Drinks', 'Liquor', 'Inuman'])('treats the category "%s" as alcohol', (name) => {
    expect(isAlcoholCategoryName(name)).toBe(true)
  })

  it.each(['Drinks', 'Non-alcoholic Drinks', 'Mocktails', 'Coffee', 'Desserts', 'Rice Meals'])('treats the category "%s" as fine', (name) => {
    expect(isAlcoholCategoryName(name)).toBe(false)
  })
})

describe('corrections from App Studio', () => {
  const rules = (patch: Partial<{ notCat: string[]; notItem: string[]; cat: string[]; item: string[] }>): AppMenuRules => ({
    notAlcohol: { categoryIds: patch.notCat ?? [], itemIds: patch.notItem ?? [] },
    alcohol: { categoryIds: patch.cat ?? [], itemIds: patch.item ?? [] },
  })

  it('hides every item of an alcohol category, by reason', () => {
    expect(alcoholReason({ id: ITEM, name: 'House Special', categoryId: CAT }, { id: CAT, name: 'Cocktails' }, NO_MENU_RULES)).toBe('category')
  })

  it('a cleared category keeps its items unless their own name is alcohol', () => {
    const cleared = rules({ notCat: [CAT] })
    expect(alcoholReason({ id: ITEM, name: 'House Special', categoryId: CAT }, { id: CAT, name: 'Cocktails' }, cleared)).toBeNull()
    expect(alcoholReason({ id: ITEM, name: 'Red Horse', categoryId: CAT }, { id: CAT, name: 'Cocktails' }, cleared)).toBe('name')
  })

  it("an item's own correction wins both ways", () => {
    expect(alcoholReason({ id: ITEM, name: 'Red Horse', categoryId: CAT }, { id: CAT, name: 'Beers' }, rules({ notItem: [ITEM] }))).toBeNull()
    expect(alcoholReason({ id: ITEM, name: 'House Punch', categoryId: CAT }, { id: CAT, name: 'Drinks' }, rules({ item: [ITEM] }))).toBe('marked')
    expect(alcoholReason({ id: ITEM, name: 'House Punch', categoryId: CAT }, { id: CAT, name: 'Drinks' }, rules({ cat: [CAT] }))).toBe('marked')
  })

  it('lists the hidden ids', () => {
    const items = [
      { id: 'a', name: 'Tapsilog', categoryId: CAT },
      { id: 'b', name: 'San Mig Light', categoryId: CAT },
    ]
    expect([...alcoholItemIds(items, [{ id: CAT, name: 'Meals' }], NO_MENU_RULES)]).toEqual(['b'])
  })

  it('reads a broken stored value as no corrections', () => {
    expect(readMenuRules({ notAlcohol: 'x' })).toEqual(NO_MENU_RULES)
    expect(readMenuRules(null)).toEqual(NO_MENU_RULES)
    expect(readMenuRules({ alcohol: { itemIds: [ITEM] } }).alcohol.itemIds).toEqual([ITEM])
  })
})

describe('untidy rows', () => {
  it('never reads a missing name as alcohol', () => {
    expect(isAlcoholItemName(undefined)).toBe(false)
    expect(isAlcoholCategoryName(null)).toBe(false)
    expect(alcoholReason({ id: ITEM, name: null, categoryId: CAT }, { id: CAT, name: undefined }, NO_MENU_RULES)).toBeNull()
  })
})

describe('App Studio report and corrections', () => {
  const BAR = '00000000-0000-4000-8000-0000000000c2'
  const items = [
    { id: 'a', name: 'Tapsilog', categoryId: CAT },
    { id: 'b', name: 'San Mig Light', categoryId: CAT },
    { id: 'c', name: 'House Special', categoryId: BAR },
  ]
  const categories = [
    { id: CAT, name: 'Meals' },
    { id: BAR, name: 'Cocktails' },
  ]

  it('lists what is hidden and why, and the sections involved', () => {
    expect(alcoholReport(items, categories, NO_MENU_RULES)).toEqual({
      hidden: [
        { id: 'b', name: 'San Mig Light', categoryId: CAT, categoryName: 'Meals', reason: 'name' },
        { id: 'c', name: 'House Special', categoryId: BAR, categoryName: 'Cocktails', reason: 'category' },
      ],
      categories: [{ id: BAR, name: 'Cocktails', state: 'detected' }],
    })
  })

  it('moves a dish or section between the lists, never keeping it in both', () => {
    let rules = setItemRule(NO_MENU_RULES, 'b', 'notAlcohol')
    rules = setItemRule(rules, 'b', 'alcohol')
    expect(rules.notAlcohol.itemIds).toEqual([])
    expect(rules.alcohol.itemIds).toEqual(['b'])
    expect(setItemRule(rules, 'b', null)).toEqual(NO_MENU_RULES)
    const cleared = setCategoryRule(NO_MENU_RULES, BAR, 'notAlcohol')
    expect(alcoholReport(items, categories, cleared).categories).toEqual([{ id: BAR, name: 'Cocktails', state: 'cleared' }])
    expect(alcoholReport(items, categories, cleared).hidden.map((entry) => entry.id)).toEqual(['b'])
  })
})

// Shapes seen on real platform menus (2026-11-13), category → dish → hidden?
describe.each([
  // Bars and liquor shelves
  ['Beers', 'San Mig Light', true],
  ['Drinks', 'Red Horse Can', true],
  ['Drinks', 'Jinro Soju', true],
  ['Drinks', 'Kirin Ichiban', true],
  ['Other Beverages', 'Yuzu Highball (330ml)', true],
  ['Water, Soda, Alcohols', 'Tanduay Select 770ml', true],
  ['Water, Soda, Alcohols', 'EMPERADOR CLVB', true],
  ['Water, Soda, Alcohols', 'Smirnoff Mule', true],
  ['Water, Soda, Alcohols', 'Coke in Can', false],
  ['Water, Soda, Alcohols', 'Mineral Water', false],
  ['Pitchers', 'Pitcher - Margarita', true],
  ['Cocktail', 'Painkiller', true],
  ['ALCOHOLIC SLUSHIES', 'SUMMER AFTERGLOW SLUSH', true],
  ['TEQUILLA', 'Tequila Rose', true],
  ['Wine', 'Merlot', true],
  ['Premium Spirits / Liquors', 'Black Label', true],
  ['Korean Drinks', 'The Original Plum Wine 375ml', true],
  ['Korean Drinks', 'Virgil’s Root Beer', false],
  // Food that borrows the words
  ['Beer Match', 'Pork Sisig', false],
  ['Main Course', 'Beer Kare-Kare', false],
  ['Noodles & Pasta (3-5 PAX)', 'Tequila Cream Tide Pasta', false],
  ['HOT BOX - BEEF', 'Beef Marsala (Red wine & Mushroom)', false],
  ['Ala Carte', 'Salmon Sake', false],
  ['Appetizers', 'Pizza Margarita', false],
  ['Il Pizzaiolo', 'Margherita Originale', false],
  ['Cocktail Sausages', 'Hungarian Cocktail Sausage', false],
  ['Frozen Goods', 'Purefoods Tender Juicy Hotdog Cocktail 1kg', false],
  ['Others', 'Todays F.Cocktail 836g', false],
  ['Others', 'Old Orchard Cranberry Juice Cocktail 1.89ml', false],
  ['Chicken Meals', 'Korean fried chicken - Bucket', false],
  // Shop shelves
  ['Dishwashing Liquid', 'Joy Lemon Scent Dishwashing Liquid 140ml', false],
  ['Oil', 'Palm Oil Gin Bottle', false],
  ['Others', 'Lorins Patis Gin Plastic 350ml', false],
  ['Coffee', 'San Mig Super Coffee Original 7g', false],
  ['Korean Food', 'Mirin Rice Wine Oil 500ml', false],
  ['Cocktail Toothpicks', 'TS-109 Cocktail Toothpick', false],
  // Milk-tea bars name drinks after cocktails
  ['Signature Boozeless Milktails', 'Wintermelon Whiskey', false],
  ['Special Boozeless Milktails', 'Nutella Negroni', false],
  ['Milktea w/ Pearls', 'Sapporo Wintermelon', false],
  ['FRAPPE', 'Butter Beer', false],
  ['Matcha Bar', 'Purple Matcha', false],
] as const)('%s › %s', (categoryName, name, hidden) => {
  it(hidden ? 'is kept out of the app' : 'stays in the app', () => {
    const reason = alcoholReason({ id: ITEM, name, categoryId: CAT }, { id: CAT, name: categoryName }, NO_MENU_RULES)
    expect(reason !== null).toBe(hidden)
  })
})
