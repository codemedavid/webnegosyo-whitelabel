import Link from 'next/link'
import Image from 'next/image'
import {
  ArrowRight,
  CirclePlay,
  Smartphone,
  Plus,
  Signal,
  Wifi,
  BatteryFull,
  ChevronLeft,
  Ellipsis,
} from 'lucide-react'
import { SmartMenuMark } from '@/components/shared/smartmenu-mark'
import { Navigation, Cta } from './controls'
import { ShiftDemo } from './shift-demo'
import { Plans } from './plans'
import { salesQuestion, shift, support } from './sample'
import { MerchantWall } from './merchant-wall'
import { StoreDay } from './store-day'
import { LoyaltyPreview } from './loyalty-preview'
import { ProductTour } from './product-tour'
import './home.css'
import './sections.css'

function Brand() {
  return (
    <a className="sm-brand" href="#top" aria-label="SmartMenu home">
      <SmartMenuMark />
      <span>SmartMenu</span>
    </a>
  )
}

function SalesPreview() {
  const sample = shift(false)
  return (
    <div className="sm-phone">
      <div className="sm-status" aria-hidden="true">
        9:41
        <i />
        <span>
          <Signal />
          <Wifi />
          <BatteryFull />
        </span>
      </div>
      <div className="sm-speaker">
        <ChevronLeft aria-hidden />
        <Image src="/assistant/owl-96.webp" width={36} height={36} alt="" unoptimized /> AI Manager{' '}
        <Ellipsis aria-hidden />
      </div>
      <div className="sm-preview">
        <p lang="fil">{salesQuestion}</p>
        <div className="sm-answer">
          <div className="sm-report">
            <div>
              <span>Today’s sales</span>
              <strong>{sample.sales}</strong>
            </div>
            <svg viewBox="0 0 134 58" aria-hidden="true">
              <defs>
                <linearGradient id="sales-fill" x2="0%" y2="100%">
                  <stop stopColor="#13a269" stopOpacity=".23" />
                  <stop offset="1" stopColor="#13a269" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                fill="url(#sales-fill)"
                d="M3 47 14 42 23 45 36 32 46 36 58 24 71 30 83 20 93 24 105 12 115 16 129 5V58H3Z"
              />
              <path
                fill="none"
                stroke="#119765"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 47 14 42 23 45 36 32 46 36 58 24 71 30 83 20 93 24 105 12 115 16 129 5"
              />
              <circle cx="129" cy="5" r="4" fill="#119765" />
            </svg>
          </div>
          <div className="sm-compare">
            <b>↗ {sample.change}%</b> vs yesterday <span>·</span> {sample.orders} orders
          </div>
        </div>
      </div>
      <small>Sample data · Kape Juan</small>
    </div>
  )
}

function Hero() {
  return (
    <section className="sm-hero" aria-label="SmartMenu for Filipino food businesses">
      <div className="sm-table" aria-hidden>
        {['latte', 'croissant', 'tapsilog', 'wings'].map((dish) => (
          <div className={'sm-' + dish} key={dish}>
            <Image src={'/landing/photos/' + dish + '.webp'} fill alt="" unoptimized priority />
          </div>
        ))}
      </div>
      <div className="sm-intro">
        <h1>
          An <span>AI Manager</span> for
          <br />
          your food business.
        </h1>
        <p className="sm-lede">
          Check sales, track stock, and manage orders from your phone.{' '}
          <span lang="fil">Kahit wala ka sa store.</span>
        </p>
        <div id="hero-cta" className="sm-actions">
          <Cta location="hero">
            Get started <ArrowRight size={19} />
          </Cta>
          <Cta location="walkthrough" href="#demo" secondary>
            <CirclePlay size={21} /> Try the demo
          </Cta>
        </div>
      </div>
      <SalesPreview />
    </section>
  )
}

const questions = [
  [
    'Can customers order directly from Messenger?',
    'With your Facebook Page connected, customers can add simple items in chat and finish checkout on your SmartMenu site. They can also open your link or scan a QR code without installing an app.',
  ],
  [
    'Can I check the store from home?',
    'Oo. Sign in to the merchant app or web dashboard to review orders and sales. With AI Manager enabled, store-wide accounts can ask questions in Taglish. Access depends on permissions, enabled features and daily usage limits.',
  ],
  [
    'Will AI change my menu on its own?',
    'You review the proposed change first. For example, you can ask to mark a drink sold out, then confirm or cancel. Only authorized accounts can make menu changes.',
  ],
  [
    'Do I need new equipment?',
    'Customers can use their phones. Your team can use the merchant app on Android or iPhone, or the web dashboard. For receipt or kitchen printing, send us your device and printer model so we can check compatibility before you buy.',
  ],
  [
    'Can I arrange pickup or delivery?',
    'You can offer pickup or delivery on your ordering site. Once Lalamove is connected, your team can request a quote and book a rider from an order. Delivery charges depend on the trip.',
  ],
  [
    'How can I bring customers back?',
    'Set up a digital stamp card for your suki. You can also offer bundles at checkout and send reward reminders to customers who opt in when SMS is configured.',
  ],
  [
    'What happens after I sign up?',
    'Choose a plan and share your store and contact details. The team will reach out to confirm your plan and any setup costs. Once your payment is verified, you’ll get a private link to set up your store.',
  ],
]

export function SmartMenuHome() {
  return (
    <div className="sm-home" id="top">
      <header className="sm-header">
        <div className="sm-wrap">
          <Brand />
          <Navigation />
          <div className="sm-actions">
            <Link prefetch={false} href="/download" className="sm-download">
              <Smartphone size={16} /> Download app
            </Link>
            <Cta location="header">
              Get started <ArrowRight size={17} />
            </Cta>
          </div>
        </div>
      </header>
      <main>
        <Hero />
        <StoreDay />
        <ShiftDemo />
        <ProductTour />
        <MerchantWall />
        <LoyaltyPreview />
        <Plans />
        <section className="sm-faq sm-wrap" id="faq">
          <div>
            <h2>Questions?</h2>
            <a href={support}>
              Talk to us on Messenger <ArrowRight size={16} />
            </a>
          </div>
          <div>
            {questions.map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <Plus size={20} />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
        <section className="sm-close">
          <Image src="/landing/photos/cafe-owner.webp" fill alt="Café owner checking her phone" unoptimized />
          <div className="sm-wrap">
            <h2>
              Take the day off.
              <br />
              Stay in the loop.
            </h2>
            <p>Let your team handle the rush. Your next sales update is one question away.</p>
            <Cta location="footer">
              Get started <ArrowRight size={19} />
            </Cta>
          </div>
        </section>
      </main>
      <footer className="sm-wrap">
        <Brand />
        <span>© {new Date().getFullYear()} WebNegosyo</span>
        <Link prefetch={false} href="/privacy">
          Privacy
        </Link>
        <Link prefetch={false} href="/terms">
          Terms
        </Link>
        <Link prefetch={false} href="/support">
          Support
        </Link>
      </footer>
    </div>
  )
}
