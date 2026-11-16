'use client'

import { Check, ChevronLeft, MapPin, Star } from 'lucide-react'
import type { BrandKit } from '@/lib/brand-kit/kit'
import { themeColors, type ThemeColors } from '@/lib/brand-theme/theme'
import { FONT_PAIRS } from '@/lib/storefront-theme'
import type { PreviewMenuRow } from './preview-menu'

/**
 * The cart, checkout and order-status screens of a store with a brand kit,
 * drawn from `themeColors(kit)`: the same colours the build saves for
 * `cart_*`, `checkout_*` and the tracking page, so what the owner sees here is
 * what their customers get. Sketches, not the real pages (those exist only
 * once the store is built).
 */

export const KIT_SCREENS = ['menu', 'cart', 'checkout', 'status'] as const
export type KitScreen = (typeof KIT_SCREENS)[number]
export const KIT_SCREEN_LABELS: Record<KitScreen, string> = { menu: 'Menu', cart: 'Cart', checkout: 'Checkout', status: 'Order status' }

const CORNERS: Record<BrandKit['roundness'], number> = { sharp: 4, soft: 12, round: 999 }

interface ScreenProps {
  kit: BrandKit
  rows: PreviewMenuRow[]
  storeName: string
}

function price(row: PreviewMenuRow | undefined, fallback: number): number {
  const value = Number(row?.price)
  return Number.isFinite(value) && value > 0 ? value : fallback
}

function sampleLines(rows: PreviewMenuRow[]) {
  const picked = rows.slice(0, 2)
  const lines = picked.length > 0 ? picked : [{ name: 'Your best seller', price: '', isBestSeller: true }, { name: 'Another favourite', price: '', isBestSeller: false }]
  return lines.map((row, index) => ({ name: row.name, qty: index === 0 ? 2 : 1, each: price(row, index === 0 ? 150 : 95) }))
}

function Heading({ kit, colors, children }: { kit: BrandKit; colors: ThemeColors; children: React.ReactNode }) {
  const font = FONT_PAIRS[kit.fontPair]
  return <p className="text-[15px] leading-tight" style={{ fontFamily: font.heading, fontWeight: font.headingWeight, color: colors.text }}>{children}</p>
}

function TopBar({ title, colors }: { title: string; colors: ThemeColors }) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-3 pb-2.5" style={{ borderColor: colors.border, backgroundColor: colors.surface }}>
      <ChevronLeft className="h-4 w-4" style={{ color: colors.text }} aria-hidden />
      <span className="text-[12px] font-bold" style={{ color: colors.text }}>{title}</span>
    </div>
  )
}

function Button({ kit, colors, children }: { kit: BrandKit; colors: ThemeColors; children: React.ReactNode }) {
  return (
    <span className="flex h-9 items-center justify-center text-[11px] font-bold" style={{ backgroundColor: colors.button, color: colors.buttonInk, borderRadius: Math.min(CORNERS[kit.roundness], 18) }}>
      {children}
    </span>
  )
}

function CartScreen({ kit, rows }: ScreenProps) {
  const colors = themeColors(kit)
  const lines = sampleLines(rows)
  const total = lines.reduce((sum, line) => sum + line.qty * line.each, 0)
  return (
    <>
      <TopBar title="Your cart" colors={colors} />
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3" style={{ backgroundColor: colors.background }}>
        {lines.map((line) => (
          <div key={line.name} className="flex items-center gap-2 border p-2" style={{ borderColor: colors.border, backgroundColor: colors.surface, borderRadius: Math.min(CORNERS[kit.roundness], 14) }}>
            <span className="h-9 w-9 shrink-0" style={{ backgroundColor: colors.tint, borderRadius: Math.min(CORNERS[kit.roundness], 10) }} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11px] font-semibold" style={{ color: colors.text }}>{line.name}</span>
              <span className="text-[10px] font-bold tabular-nums" style={{ color: colors.brandText }}>₱{line.each}</span>
            </span>
            <span className="flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold" style={{ backgroundColor: colors.tint, color: colors.tintInk }}>− {line.qty} +</span>
          </div>
        ))}
        <div className="mt-1 rounded-xl p-2.5" style={{ backgroundColor: colors.tint }}>
          <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: colors.tintInk }}>Add to your order?</p>
          <p className="mt-0.5 text-[11px]" style={{ color: colors.tintInk }}>Your add-on offers show here</p>
        </div>
        <div className="mt-auto space-y-2">
          <div className="flex justify-between text-[11px] font-bold" style={{ color: colors.text }}><span>Total</span><span className="tabular-nums">₱{total}</span></div>
          <Button kit={kit} colors={colors}>Checkout</Button>
        </div>
      </div>
    </>
  )
}

function CheckoutScreen({ kit, rows }: ScreenProps) {
  const colors = themeColors(kit)
  const total = sampleLines(rows).reduce((sum, line) => sum + line.qty * line.each, 0)
  const field = (label: string) => (
    <span className="block border px-2.5 py-2 text-[10px]" style={{ borderColor: colors.border, backgroundColor: colors.surface, color: colors.textMuted, borderRadius: Math.min(CORNERS[kit.roundness], 10) }}>{label}</span>
  )
  return (
    <>
      <TopBar title="Checkout" colors={colors} />
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3" style={{ backgroundColor: colors.background }}>
        <div className="grid grid-cols-2 gap-1.5">
          <span className="rounded-lg py-1.5 text-center text-[10px] font-bold" style={{ backgroundColor: colors.button, color: colors.buttonInk }}>Pickup</span>
          <span className="rounded-lg border py-1.5 text-center text-[10px] font-semibold" style={{ borderColor: colors.border, color: colors.text, backgroundColor: colors.surface }}>Delivery</span>
        </div>
        <Heading kit={kit} colors={colors}>Your details</Heading>
        {field('Name')}
        {field('Mobile number')}
        <Heading kit={kit} colors={colors}>Pay with</Heading>
        <div className="flex items-center gap-2 border px-2.5 py-2" style={{ borderColor: colors.brandText, backgroundColor: colors.surface, borderRadius: Math.min(CORNERS[kit.roundness], 10) }}>
          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full" style={{ backgroundColor: colors.button }}><Check className="h-2.5 w-2.5" style={{ color: colors.buttonInk }} aria-hidden /></span>
          <span className="text-[10px] font-semibold" style={{ color: colors.text }}>Cash</span>
        </div>
        <div className="mt-auto"><Button kit={kit} colors={colors}>Place order · ₱{total}</Button></div>
      </div>
    </>
  )
}

function StatusScreen({ kit, storeName }: ScreenProps) {
  const colors = themeColors(kit)
  const steps = ['Order received', 'Preparing', 'Ready for pickup']
  return (
    <div className="flex min-h-0 flex-1 flex-col" style={{ backgroundColor: colors.background }}>
      <div className="px-4 pb-5 pt-3" style={{ background: `linear-gradient(160deg, ${colors.band}, ${colors.bandEnd})`, color: colors.bandInk }}>
        <p className="text-[10px] font-semibold uppercase tracking-wide opacity-90">{storeName}</p>
        <p className="mt-1 text-[17px] leading-tight" style={{ fontFamily: FONT_PAIRS[kit.fontPair].heading, fontWeight: FONT_PAIRS[kit.fontPair].headingWeight }}>We are making your order</p>
        <p className="mt-1 text-[10px] opacity-90">Order #12 · Pickup</p>
      </div>
      <div className="-mt-3 mx-3 space-y-2.5 border p-3" style={{ borderColor: colors.border, backgroundColor: colors.surface, borderRadius: Math.min(CORNERS[kit.roundness], 14) }}>
        {steps.map((label, index) => (
          <div key={label} className="flex items-center gap-2">
            <span className="flex h-4 w-4 items-center justify-center rounded-full" style={{ backgroundColor: index < 2 ? colors.button : colors.border }}>
              {index < 2 && <Check className="h-2.5 w-2.5" style={{ color: colors.buttonInk }} aria-hidden />}
            </span>
            <span className="text-[11px]" style={{ color: index < 2 ? colors.text : colors.textMuted, fontWeight: index === 1 ? 700 : 500 }}>{label}</span>
          </div>
        ))}
      </div>
      <div className="mx-3 mt-2.5 rounded-xl p-3" style={{ backgroundColor: colors.tint }}>
        <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: colors.tintInk }}>Your stamp card</p>
        <div className="mt-1.5 flex gap-1">
          {Array.from({ length: 6 }, (_, index) => (
            <span key={index} className="flex h-5 w-5 items-center justify-center rounded-full border" style={{ borderColor: colors.tintInk, backgroundColor: index < 2 ? colors.accent : 'transparent' }}>
              {index < 2 && <Star className="h-2.5 w-2.5" style={{ color: colors.accentInk, fill: colors.accentInk }} aria-hidden />}
            </span>
          ))}
        </div>
      </div>
      <p className="mx-3 mt-2.5 flex items-center gap-1 text-[10px]" style={{ color: colors.textMuted }}><MapPin className="h-3 w-3" aria-hidden /> Pick up at the counter</p>
    </div>
  )
}

export function KitScreenBody({ screen, ...props }: ScreenProps & { screen: Exclude<KitScreen, 'menu'> }) {
  if (screen === 'cart') return <CartScreen {...props} />
  if (screen === 'checkout') return <CheckoutScreen {...props} />
  return <StatusScreen {...props} />
}

/** The tabs under the phone. */
export function KitScreenTabs({ screen, onChange }: { screen: KitScreen; onChange: (screen: KitScreen) => void }) {
  return (
    <div className="mt-3 flex justify-center gap-1 rounded-full bg-white/80 p-1 shadow-sm ring-1 ring-black/5" role="tablist" aria-label="Preview page">
      {KIT_SCREENS.map((item) => (
        <button
          key={item}
          type="button"
          role="tab"
          aria-selected={screen === item}
          onClick={() => onChange(item)}
          className="min-h-9 whitespace-nowrap rounded-full px-2 text-[11.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ob-accent,#17130F)]"
          style={{ backgroundColor: screen === item ? '#17130F' : 'transparent', color: screen === item ? '#FFFFFF' : '#5C544D' }}
        >
          {KIT_SCREEN_LABELS[item]}
        </button>
      ))}
    </div>
  )
}

