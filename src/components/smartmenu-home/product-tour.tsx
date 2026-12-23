'use client'

import Image from 'next/image'
import { useRef, useState } from 'react'
import {
  ArrowRight,
  ChartColumn,
  ChefHat,
  ClipboardList,
  CreditCard,
  Gift,
  Heart,
  Layers,
  MessageCircle,
  MessageSquareText,
  PackageOpen,
  ReceiptText,
  ScanLine,
  ShoppingBag,
  Smartphone,
  Store,
  Truck,
  UserRoundCheck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { Cta, track } from './controls'

type TourStop = {
  label: string
  icon: LucideIcon
  headline: string
  screen: string
  alt: string
  tools: [LucideIcon, string, string][]
}

const tour: TourStop[] = [
  {
    label: 'Orders',
    icon: ShoppingBag,
    headline: 'Let customers order their way.',
    screen: '02-orders',
    alt: 'Sample SmartMenu Orders screen with dine-in, pickup and delivery tickets',
    tools: [
      [
        Smartphone,
        'Online menu & QR codes',
        'Share a link or put a QR code on each table. Customers can order without installing an app.',
      ],
      [
        Layers,
        'Menu builder',
        'Add photos, sizes, extras and combos. Update prices and availability in one place.',
      ],
      [
        MessageCircle,
        'Messenger ordering',
        'Connect your Facebook Page so customers can start an order in chat and finish on your site.',
      ],
      [
        Truck,
        'Pickup & delivery',
        'Offer pickup or delivery. Connect Lalamove to get quotes and book riders from an order.',
      ],
    ],
  },
  {
    label: 'POS',
    icon: Store,
    headline: 'Keep the line moving.',
    screen: '03-register',
    alt: 'SmartMenu register showing dishes, quantities and a printed receipt',
    tools: [
      [
        ScanLine,
        'Point of sale & kiosk',
        'Ring up walk-ins at the counter or set up a tablet for self-service orders.',
      ],
      [
        CreditCard,
        'Payments & receipts',
        'Split a bill, record cash or e-wallet payments and print receipts on a compatible printer.',
      ],
      [
        ChefHat,
        'Kitchen display',
        'Give the kitchen its own ticket queue. Cooks can mark orders ready as they finish each dish.',
      ],
      [
        UserRoundCheck,
        'Staff & shifts',
        'Set staff permissions, track cashier shifts and check the cash drawer at closing.',
      ],
    ],
  },
  {
    label: 'Reports',
    icon: ChartColumn,
    headline: 'Know what sold and what it cost.',
    screen: '06-reports',
    alt: 'Sample weekly revenue report showing sales from regulars and first-time customers',
    tools: [
      [
        ReceiptText,
        'Sales reports',
        'Check daily sales, bestsellers and payment totals. Compare first-time customers with regulars.',
      ],
      [
        PackageOpen,
        'Inventory & recipes',
        'Link ingredients to dishes, track stock as you sell and set reorder levels.',
      ],
      [
        Wallet,
        'Expenses & bills',
        'Record supplier purchases and operating expenses. Keep upcoming bills in view.',
      ],
      [
        MessageSquareText,
        'AI Manager',
        'Ask about sales or stock in Taglish. Review proposed menu changes before they go live.',
      ],
    ],
  },
  {
    label: 'Loyalty',
    icon: Heart,
    headline: 'Reach regulars who haven’t been back.',
    screen: '07-loyalty',
    alt: 'Sample digital loyalty card with seven stamps toward a free chicken inasal',
    tools: [
      [
        Gift,
        'Digital stamp cards',
        'Let customers save a rewards card in Apple Wallet or Google Wallet and collect stamps at the counter.',
      ],
      [Users, 'Customer history', 'See who orders often and which regulars haven’t visited in a while.'],
      [
        ClipboardList,
        'Offers & vouchers',
        'Suggest add-ons at checkout, bundle dishes together or share a voucher for the next visit.',
      ],
      [
        MessageSquareText,
        'SMS campaigns',
        'Use a connected phone to send reward reminders and offers to customers who opt in.',
      ],
    ],
  },
]

export function ProductTour() {
  const [current, setCurrent] = useState(tour[0])
  const panel = useRef<HTMLDivElement>(null)
  function choose(stop: TourStop) {
    setCurrent(stop)
    track('Tour', stop.label)
    // On phones the chooser sticks while the visitor reads the feature list.
    // Bring the new screenshot back into view when switching from there.
    const el = panel.current
    if (el && el.getBoundingClientRect().top < 0) {
      el.scrollIntoView({
        block: 'start',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
    }
  }
  return (
    <section className="sm-tour" id="included" aria-labelledby="sm-tour-title">
      <div className="sm-wrap">
        <div className="sm-center">
          <h2 id="sm-tour-title">What’s included in SmartMenu?</h2>
          <p>Every plan includes online ordering, POS, inventory and sales reports.</p>
        </div>
        <div role="group" aria-label="Explore SmartMenu tools" className="sm-selector">
          {tour.map((stop) => {
            const Icon = stop.icon
            return (
              <button
                key={stop.label}
                aria-pressed={current === stop}
                aria-controls="sm-tour-panel"
                onClick={() => choose(stop)}
              >
                <Icon size={20} strokeWidth={1.8} aria-hidden />
                {stop.label}
              </button>
            )
          })}
        </div>
        <div ref={panel} id="sm-tour-panel" aria-live="polite">
          <div className="sm-spread" key={current.label}>
            <div className="sm-tools">
              <h3>{current.headline}</h3>
              <ul>
                {current.tools.map(([Icon, label, description]) => (
                  <li key={label}>
                    <Icon size={23} strokeWidth={1.8} aria-hidden />
                    <div>
                      <h4>{label}</h4>
                      <p>{description}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
            <div className="sm-screenshot" data-screen={current.screen}>
              <Image
                unoptimized
                width={645}
                height={1398}
                src={'/download/screens/' + current.screen + '.webp'}
                alt={current.alt}
              />
            </div>
          </div>
        </div>
        <div className="sm-tour-end">
          <p>
            We’ll confirm AI Manager access, integrations and compatible devices with you. Delivery and SMS
            charges may apply.
          </p>
          <Cta location="tour">
            Compare plans <ArrowRight size={18} />
          </Cta>
        </div>
      </div>
    </section>
  )
}
