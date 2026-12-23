'use client'

import { useState } from 'react'
import Image from 'next/image'
import { ChevronDown } from 'lucide-react'
import { merchants } from './merchants'

export function MerchantWall() {
  const [expanded, setExpanded] = useState(false)
  return (
    <section className="sm-proof sm-wrap" id="proof">
      <h2>
        We’ve worked with <span>400+</span> food businesses.
      </h2>
      <ul id="sm-merchants" data-expanded={expanded}>
        {merchants.map(([slug, name]) => (
          <li key={slug}>
            <Image
              unoptimized
              src={'/landing/merchants/' + slug + '.webp'}
              alt={name}
              width={92}
              height={92}
            />
          </li>
        ))}
      </ul>
      <button
        aria-expanded={expanded}
        aria-controls="sm-merchants"
        onClick={() => {
          setExpanded(!expanded)
          if (expanded) document.getElementById('proof')?.scrollIntoView()
        }}
      >
        {expanded ? 'Show fewer' : 'See more merchants'} <ChevronDown size={18} />
      </button>
    </section>
  )
}
