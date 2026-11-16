'use client'

import { useState } from 'react'
import { Check, Moon, RotateCcw, Sparkles, Sun } from 'lucide-react'
import { BRAND_MOODS, FONT_PAIR_LABELS, KIT_FONT_PAIRS, MOODS, type BrandMood, type KitFontPair } from '@/lib/brand-kit/catalog'
import { inkOn } from '@/lib/brand-kit/color'
import { kitColors, type BrandKit, type BrandKitOverrides } from '@/lib/brand-kit/kit'
import { FONT_PAIRS, buildStorefrontFontsHref } from '@/lib/storefront-theme'
import { Chip, FOCUS_RING, GroupLabel, OB, Shimmer } from './onboarding-ui'
import { SUGGESTED_COLORS } from './onboarding-theme'

/**
 * The brand kit read from the logo, as taps: which colour does which job,
 * the feel, the lettering, light or dark. Every tap is an override the build
 * honours (`answers.brandKit`); "Back to my logo" drops them all.
 */

type ColorRole = 'primary' | 'secondary' | 'accent'

const ROLE_LABELS: Record<ColorRole, { title: string; hint: string }> = {
  primary: { title: 'Main', hint: 'Buttons, header, prices' },
  secondary: { title: 'Second', hint: 'Bands and badges' },
  accent: { title: 'Accent', hint: 'Small highlights' },
}
const ROLES: readonly ColorRole[] = ['primary', 'secondary', 'accent']
const MAX_CHOICES = 12

const FONT_FAMILIES = [...new Set(KIT_FONT_PAIRS.map((pair) => FONT_PAIRS[pair].heading.split(',')[0].replace(/'/g, '').trim()))]
const FONTS_HREF = buildStorefrontFontsHref(FONT_FAMILIES)

function moodOrder(kit: BrandKit): BrandMood[] {
  return [...new Set<BrandMood>([kit.mood, ...kit.altMoods, ...BRAND_MOODS])]
}

function roleColor(kit: BrandKit, role: ColorRole): string | null {
  return role === 'primary' ? kit.roles.primary : role === 'secondary' ? kit.roles.secondary : kit.roles.accent
}

interface BrandKitCardProps {
  kit: BrandKit
  overrides: BrandKitOverrides
  isReading: boolean
  onChange: (overrides: BrandKitOverrides) => void
}

export function BrandKitCard({ kit, overrides, isReading, onChange }: BrandKitCardProps) {
  const [role, setRole] = useState<ColorRole>('primary')
  const fromLogo = kitColors(kit)
  const choices = [...new Set([...fromLogo, ...SUGGESTED_COLORS.map((color) => color.hex)])].slice(0, MAX_CHOICES)
  const current = roleColor(kit, role)
  const hasOverrides = Object.keys(overrides).length > 0
  const set = (patch: BrandKitOverrides) => onChange({ ...overrides, ...patch })

  return (
    <section className="space-y-7 rounded-2xl border p-4 sm:p-5" style={{ borderColor: OB.line }} aria-busy={isReading} aria-label="Your brand kit">
      {FONTS_HREF && <link rel="stylesheet" href={FONTS_HREF} precedence="default" />}
      <div className="flex items-start gap-3">
        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full" style={{ backgroundColor: OB.wash }}>
          <Sparkles className="h-5 w-5" style={{ color: OB.ink }} aria-hidden />
          {isReading && <Shimmer />}
        </span>
        <div className="min-w-0 flex-1" aria-live="polite">
          <p className="text-[15px] font-semibold" style={{ color: OB.ink }}>{isReading ? 'Reading your logo…' : 'Your brand kit'}</p>
          <p className="text-[13px] leading-relaxed" style={{ color: OB.muted }}>
            {isReading ? 'Colors are in. Now we look at the feel and the lettering.' : `It feels ${MOODS[kit.mood].words.join(', ')}. Every page uses it: menu, cart, checkout, order status.`}
          </p>
        </div>
      </div>

      <div className="space-y-3">
        <GroupLabel hint="Tap a job, then a color.">Colors</GroupLabel>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Color jobs">
          {ROLES.map((item) => {
            const color = roleColor(kit, item)
            const isSelected = role === item
            return (
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => setRole(item)}
                className={`flex min-h-16 flex-col items-start gap-1 rounded-xl border p-2.5 text-left ${FOCUS_RING}`}
                style={{ borderColor: isSelected ? OB.ink : OB.lineStrong, boxShadow: isSelected ? `0 0 0 1px ${OB.ink}` : 'none' }}
              >
                <span className="h-6 w-full rounded-md" style={{ backgroundColor: color ?? OB.wash, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.08)' }} aria-hidden />
                <span className="text-[13px] font-semibold" style={{ color: OB.ink }}>{ROLE_LABELS[item].title}</span>
                <span className="text-[11px] leading-tight" style={{ color: OB.muted }}>{color ? ROLE_LABELS[item].hint : 'None'}</span>
              </button>
            )
          })}
        </div>
        <div className="flex flex-wrap gap-2.5" aria-label={`${ROLE_LABELS[role].title} color`}>
          {choices.map((hex) => {
            const isSelected = current === hex
            const isFromLogo = fromLogo.includes(hex)
            return (
              <button
                key={hex}
                type="button"
                onClick={() => set({ [role]: hex })}
                aria-pressed={isSelected}
                aria-label={`${isFromLogo ? 'From your logo' : (SUGGESTED_COLORS.find((color) => color.hex === hex)?.name ?? 'Color')} ${hex}`}
                className={`relative h-10 w-10 rounded-full transition-transform duration-150 hover:scale-105 active:scale-95 ${FOCUS_RING}`}
                style={{ backgroundColor: hex, boxShadow: isSelected ? `0 0 0 3px #fff, 0 0 0 5px ${OB.ink}` : 'inset 0 0 0 1px rgba(0,0,0,0.1)' }}
              >
                {isSelected && <Check className="absolute inset-0 m-auto h-4 w-4" style={{ color: inkOn(hex) }} aria-hidden />}
              </button>
            )
          })}
          {role === 'secondary' && (
            <Chip isSelected={kit.roles.secondary === null} onClick={() => set({ secondary: null })}>None</Chip>
          )}
        </div>
      </div>

      <div className="space-y-3">
        <GroupLabel hint="Sets the corners, the menu tabs and the hero.">Feel</GroupLabel>
        <div className="flex flex-wrap gap-2">
          {moodOrder(kit).map((mood) => (
            <Chip key={mood} isSelected={kit.mood === mood} onClick={() => set({ mood })}>{MOODS[mood].label}</Chip>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <GroupLabel hint={kit.sources.fontPair === 'ai' ? 'Picked to match the lettering on your logo.' : undefined}>Lettering</GroupLabel>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {KIT_FONT_PAIRS.map((pair: KitFontPair) => {
            const isSelected = kit.fontPair === pair
            return (
              <button
                key={pair}
                type="button"
                onClick={() => set({ fontPair: pair })}
                aria-pressed={isSelected}
                className={`flex min-h-16 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left ${FOCUS_RING}`}
                style={{ borderColor: isSelected ? OB.ink : OB.lineStrong, boxShadow: isSelected ? `0 0 0 1px ${OB.ink}` : 'none' }}
              >
                <span className="text-[20px] leading-none" style={{ fontFamily: FONT_PAIRS[pair].heading, fontWeight: FONT_PAIRS[pair].headingWeight, color: OB.ink }}>Aa</span>
                <span className="mt-1 text-[12px]" style={{ color: OB.muted }}>{FONT_PAIR_LABELS[pair]}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-3">
        <GroupLabel>Page</GroupLabel>
        <div className="flex gap-2">
          <Chip isSelected={kit.mode === 'light'} onClick={() => set({ mode: 'light' })}><span className="inline-flex items-center gap-1.5"><Sun className="h-4 w-4" aria-hidden /> Light</span></Chip>
          <Chip isSelected={kit.mode === 'dark'} onClick={() => set({ mode: 'dark' })}><span className="inline-flex items-center gap-1.5"><Moon className="h-4 w-4" aria-hidden /> Dark</span></Chip>
        </div>
      </div>

      {hasOverrides && (
        <button type="button" onClick={() => onChange({})} className={`-mx-2 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-[14px] font-semibold underline decoration-1 underline-offset-4 ${FOCUS_RING}`} style={{ color: OB.ink }}>
          <RotateCcw className="h-4 w-4" aria-hidden /> Back to my logo
        </button>
      )}
    </section>
  )
}
