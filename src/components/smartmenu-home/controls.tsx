'use client'

import Link from 'next/link'
import { Menu, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { LandingViewContent } from '@/components/tracking/landing-view-content'

export function track(action: 'CTA' | 'Demo' | 'Pricing' | 'Setup' | 'Tour', detail: string) {
  try {
    window.fbq?.('trackCustom', 'SmartMenu' + action, { action: detail })
  } catch {
    // A blocked tracker must never interrupt the demo or a setup request.
  }
}

export function Navigation() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <nav
      aria-label="Main"
      className="sm-nav"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setOpen(false)
          trigger.current?.focus()
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <LandingViewContent />
      <button
        ref={trigger}
        className="sm-menu"
        aria-label="Navigation menu"
        aria-expanded={open}
        aria-controls="sm-links"
        onClick={() => setOpen(!open)}
      >
        {open ? <X /> : <Menu />}
      </button>
      <div id="sm-links" data-open={open} onClick={() => setOpen(false)}>
        <a href="#features">How it works</a>
        <a href="#included">What’s included</a>
        <a href="#proof">Merchants</a>
        <a href="#order">Pricing</a>
        <a href="#faq">FAQs</a>
        <Link prefetch={false} href="/download" className="sm-mobile-download">
          Download app
        </Link>
      </div>
    </nav>
  )
}

export function Cta({
  location,
  children,
  href = '#order',
  secondary = false,
}: {
  location: string
  children: React.ReactNode
  href?: string
  secondary?: boolean
}) {
  return (
    <a
      className={secondary ? 'sm-button sm-secondary' : 'sm-button'}
      href={href}
      onClick={() => track('CTA', location)}
    >
      {children}
    </a>
  )
}
