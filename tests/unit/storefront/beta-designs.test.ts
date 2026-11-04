/**
 * Beta designs are registered and render wherever they are saved, but only a
 * superadmin, or the admins of a store a superadmin opted in, may CHOOSE one.
 * The Studio hides the option from everyone else, and the save refuses a newly
 * chosen beta design, while a design the store already has never blocks a save.
 */
import {
  BETA_DESIGN_OPTIONS,
  canUseBetaDesigns,
  findNewBetaChoice,
  visibleSelectOptions,
} from '@/lib/beta-designs'
import { BRANDING_FIELD_INDEX } from '@/lib/branding-registry'

describe('beta design registry', () => {
  it('holds BiteSpeed back as a storefront pack and as a checkout design', () => {
    expect(BETA_DESIGN_OPTIONS.storefront_pack).toEqual(['bitespeed'])
    expect(BETA_DESIGN_OPTIONS.checkout_template).toEqual(['bitespeed'])
  })

  it('never puts a default design in beta', () => {
    expect(BETA_DESIGN_OPTIONS.storefront_pack).not.toContain('legacy')
    expect(BETA_DESIGN_OPTIONS.checkout_template).not.toContain('classic')
  })

  it('tags the Studio pickers with their beta options', () => {
    expect(BRANDING_FIELD_INDEX.storefront_pack.betaOptions).toEqual(BETA_DESIGN_OPTIONS.storefront_pack)
    expect(BRANDING_FIELD_INDEX.checkout_template.betaOptions).toEqual(BETA_DESIGN_OPTIONS.checkout_template)
  })
})

describe('canUseBetaDesigns', () => {
  it.each([
    [{ isSuperadmin: true, betaDesignsEnabled: false }, true],
    [{ isSuperadmin: false, betaDesignsEnabled: true }, true],
    [{ isSuperadmin: true, betaDesignsEnabled: true }, true],
    [{ isSuperadmin: false, betaDesignsEnabled: false }, false],
  ])('%o → %s', (access, expected) => {
    expect(canUseBetaDesigns(access)).toBe(expected)
  })
})

describe('visibleSelectOptions', () => {
  const options = ['legacy', 'bitespeed'] as const
  const beta = ['bitespeed'] as const

  it('hides beta options from a store that is not in the beta', () => {
    expect(visibleSelectOptions(options, beta, false, 'legacy')).toEqual(['legacy'])
  })

  it('offers every option to a store that can use beta designs', () => {
    expect(visibleSelectOptions(options, beta, true, 'legacy')).toEqual(['legacy', 'bitespeed'])
  })

  it('keeps a beta design the store already has, so the picker still shows it selected', () => {
    expect(visibleSelectOptions(options, beta, false, 'bitespeed')).toEqual(['legacy', 'bitespeed'])
  })

  it('leaves a picker without beta options untouched', () => {
    expect(visibleSelectOptions(options, undefined, false, 'legacy')).toEqual(options)
  })
})

describe('findNewBetaChoice', () => {
  const saved = { storefront_pack: 'legacy', checkout_template: 'classic', mobile_overrides: {} }

  it('finds a newly chosen beta storefront pack', () => {
    expect(findNewBetaChoice({ storefront_pack: 'bitespeed' }, saved)).toEqual({
      fieldId: 'storefront_pack',
      value: 'bitespeed',
    })
  })

  it('finds a newly chosen beta checkout design', () => {
    expect(findNewBetaChoice({ checkout_template: 'bitespeed' }, saved)).toEqual({
      fieldId: 'checkout_template',
      value: 'bitespeed',
    })
  })

  it('finds a beta design chosen as a phone-only override', () => {
    expect(findNewBetaChoice({ mobile_overrides: { checkout_template: 'bitespeed' } }, saved)).toEqual({
      fieldId: 'checkout_template',
      value: 'bitespeed',
    })
  })

  it('ignores a beta design the store already has, so its other edits still save', () => {
    const onBeta = { storefront_pack: 'bitespeed', checkout_template: 'classic', mobile_overrides: { checkout_template: 'bitespeed' } }
    const patch = { storefront_pack: 'bitespeed', checkout_template: 'classic', mobile_overrides: { checkout_template: 'bitespeed' } }
    expect(findNewBetaChoice(patch, onBeta)).toBeNull()
  })

  it('ignores released designs', () => {
    expect(findNewBetaChoice({ storefront_pack: 'legacy', checkout_template: 'modern' }, saved)).toBeNull()
  })

  it('treats a store with nothing saved as not having the beta design', () => {
    expect(findNewBetaChoice({ storefront_pack: 'bitespeed' }, {})).toEqual({
      fieldId: 'storefront_pack',
      value: 'bitespeed',
    })
  })
})
