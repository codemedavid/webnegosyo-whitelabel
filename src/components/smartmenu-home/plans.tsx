'use client'

import { useRef, useState } from 'react'
import { ArrowRight, Check, CircleCheck } from 'lucide-react'
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from '@/components/ui/dialog'
import { trackMetaEvent } from '@/lib/meta-pixel'
import { JOIN_QUESTIONS } from '@/components/onboarding/join-steps'
import { track } from './controls'
import { support } from './sample'
import { offers, type Offer, totalLabel } from './offers'
import { requestSetup } from '@/app/actions/smartmenu-setup'

function Setup({ offer }: { offer: Offer }) {
  const lock = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    lock.current = true
    setSaving(true)
    track('Setup', 'submit-' + offer.id)
    setError(null)
    try {
      const result = await requestSetup(offer.id, new FormData(event.currentTarget))
      if (result.error) {
        setError(result.error)
        return
      }
      setSent(true)
      track('Setup', 'saved-' + offer.id)
      trackMetaEvent('Lead', { content_name: 'SmartMenu setup', content_category: offer.id })
    } catch {
      setError('We couldn’t submit your request. Check your connection and try again.')
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          className="sm-button"
          aria-label={`Get started with ${offer.label}`}
          onClick={() => track('Pricing', offer.id)}
        >
          Get started <ArrowRight size={17} />
        </button>
      </DialogTrigger>
      <DialogContent className="sm-signup">
        <span className="sm-label">
          {offer.label} · {totalLabel(offer)}
        </span>
        {sent ? (
          <>
            <CircleCheck color="#08774d" size={36} aria-hidden />
            <DialogTitle>We got your request.</DialogTitle>
            <DialogDescription role="status">
              Our team will contact you to confirm your plan and help you get set up. Have your menu, prices
              and logo handy.
            </DialogDescription>
            <DialogClose className="sm-submit">Done</DialogClose>
          </>
        ) : (
          <>
            <DialogTitle>Let’s set up your store.</DialogTitle>
            <DialogDescription>
              Tell us how to reach you. We’ll confirm your plan and walk you through setup.
            </DialogDescription>
            <form onSubmit={submit}>
              {JOIN_QUESTIONS.map(({ key, type, autoComplete, placeholder }) => (
                <label key={key}>
                  {
                    {
                      business_name: 'Business name',
                      name: 'Your name',
                      email: 'Email address',
                      phone: 'Mobile number',
                    }[key]
                  }
                  <input
                    type={type}
                    name={key}
                    placeholder={placeholder}
                    autoComplete={autoComplete}
                    required
                    minLength={key === 'phone' ? 7 : 2}
                    maxLength={key === 'phone' ? 30 : key === 'email' ? 254 : 120}
                  />
                </label>
              ))}
              {error && (
                <p role="alert">
                  {error} <a href={support}>Contact us</a>
                </p>
              )}
              <button className="sm-submit" disabled={saving}>
                {saving ? 'Sending…' : 'Request store setup'}
              </button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function Plans() {
  return (
    <section className="sm-plans" id="order">
      <div className="sm-wrap">
        <div className="sm-center">
          <span className="sm-label">Pricing</span>
          <h2>Choose your plan.</h2>
          <p>Request setup and our team will confirm your plan and any setup costs.</p>
        </div>
        <div className="sm-tiers">
          {offers.map((offer) => {
            const savings = offers[0].price * offer.months - offer.price
            const [peso, cents] = (offer.price / offer.months).toFixed(2).split('.')
            return (
              <article key={offer.id} data-plan={offer.id}>
                {offer.id === 'annual' && <span className="sm-best">Best value</span>}
                <h3>{offer.label}</h3>
                <p>{offer.description}</p>
                <div className="sm-rate">
                  <strong>
                    ₱{peso}
                    {cents !== '00' && <span>.{cents}</span>}
                  </strong>{' '}
                  / month
                </div>
                <p>{offer.id === 'monthly' ? 'Billed monthly' : totalLabel(offer)}</p>
                <ul>
                  <li>
                    <Check size={17} />
                    {savings
                      ? `Save ₱${savings.toLocaleString('en-PH')} vs monthly`
                      : 'No long-term commitment'}
                  </li>
                  <li>
                    <Check size={17} />
                    {offer.id === 'six-month' ? 'Done-for-you setup included' : 'Setup guidance'}
                  </li>
                </ul>
                <Setup offer={offer} />
              </article>
            )
          })}
        </div>
        <p className="sm-included">
          <a href="#included">See what’s included</a> or <a href={support}>ask us on Messenger</a> about your
          setup.
        </p>
      </div>
    </section>
  )
}
