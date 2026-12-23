'use client'

import Image from 'next/image'
import { Coffee, Gift, RotateCcw, Stamp } from 'lucide-react'
import { useState } from 'react'
import { track } from './controls'

const target = 8

export function LoyaltyPreview() {
  const [earned, setEarned] = useState(false)
  return (
    <section className="sm-loyalty" aria-labelledby="sm-suki">
      <div className="sm-wrap">
        <div className="sm-repeat">
          <h2 id="sm-suki">
            Turn first-timers
            <br /> into <span lang="fil">suki.</span>
          </h2>
          <p>
            Paper stamp cards get lost. Give customers a digital card so they can see how close they are to
            their next reward.
          </p>
        </div>
        <div className="sm-perk">
          <Image unoptimized src="/landing/photos/iced-coffee.webp" alt="" width={800} height={1200} />
          <div className="sm-stamps" data-earned={earned}>
            <div className="sm-stamp-brand">
              <Coffee aria-hidden /> Kape Juan <small>Sample card</small>
            </div>
            <div className="sm-stamp-row" aria-hidden>
              {Array.from({ length: target }, (_, i) => (
                <span key={i}>{i === target - 1 ? <Gift /> : <Coffee />}</span>
              ))}
            </div>
            <div role="status">
              <strong>{earned ? 'Free iced latte earned!' : 'One stamp to go!'}</strong>
              <p>{earned ? '8 of 8 stamps · Reward ready' : '7 of 8 stamps · Free iced latte'}</p>
            </div>
            <button
              onClick={() => {
                track('Demo', earned ? 'Reset stamps' : 'Last stamp')
                setEarned(!earned)
              }}
            >
              {earned ? (
                <>
                  <RotateCcw size={17} />
                  Reset card
                </>
              ) : (
                <>
                  <Stamp size={17} />
                  Add the last stamp
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
