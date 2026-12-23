'use client'

import Image from 'next/image'
import {
  ArrowRight,
  Check,
  Coffee,
  RotateCcw,
  Store,
  MonitorSmartphone,
  QrCode,
  Tablet,
  FastForward,
  ArrowUpRight,
} from 'lucide-react'
import { useState } from 'react'
import { formatPeso } from '@/components/funnel/funnel-offer'
import { track } from './controls'
import { shift, tickets, salesQuestion } from './sample'

const channelIcons = [
  <svg key="messenger" viewBox="0 0 32 32" aria-hidden="true">
    <defs>
      <radialGradient id="sm-msg" cx="15%" cy="95%" r="115%">
        <stop stopColor="#09f" />
        <stop offset=".55" stopColor="#6253ff" />
        <stop offset=".85" stopColor="#f338b0" />
        <stop offset="1" stopColor="#ff7164" />
      </radialGradient>
    </defs>
    <path
      fill="url(#sm-msg)"
      d="M16 1C7.5 1 1 7.2 1 15.5c0 4.3 1.7 8 4.8 10.7L6 30q.1 1.7 1.8 1l4.1-2a17 17 0 0 0 4.1.5c8.5 0 15-6.1 15-14S24.5 1 16 1"
    />
    <path fill="white" d="m6 20 6.6-7.5q1-1 2-.3l4.1 2.9L26 11l-6.5 7.7q-1 1-2 .3l-4.1-3z" />
  </svg>,
  <Store key="store" />,
  <QrCode key="qr" />,
  <Tablet key="tablet" />,
  <MonitorSmartphone key="pos" />,
]

const prompts = [
  ['Sales', salesQuestion],
  ['Bestsellers', 'Ano ang mabenta sa nakaraang 7 araw?'],
  ['Stock', 'Ano ang kailangang i-restock?'],
] as const

const opening = shift(false)

export function ShiftDemo() {
  const [view, setView] = useState(0)
  const [done, setDone] = useState(false)
  const [availability, setAvailability] = useState<'available' | 'review' | 'sold'>('available')
  const data = shift(done)
  function show(index: number) {
    setView(index)
    if (availability === 'review') setAvailability('available')
    track('Demo', prompts[index][0])
  }
  function advance() {
    setDone(true)
    setView(0)
    track('Demo', 'After rush')
  }
  function decide(status: typeof availability) {
    setAvailability(status)
    track('Demo', status === 'review' ? 'Review' : status === 'sold' ? 'Confirm' : 'Cancel')
  }
  function replay() {
    setDone(false)
    setView(0)
    setAvailability('available')
    track('Demo', 'Replay')
  }
  return (
    <section className="sm-demo" id="features">
      <div className="sm-wrap">
        <div className="sm-center">
          <h2>
            Five ways to order.
            <br />
            One shared queue.
          </h2>
          <p>While your team handles the morning rush, check sales and pause a sold-out item from home.</p>
        </div>
        <div className="sm-shop" id="demo">
          <div className="sm-shophead">
            <Store size={19} /> Kape Juan <span>Sample store</span>
            <button onClick={replay} aria-label="Reset sample store">
              <RotateCcw size={17} /> <span>Replay</span>
            </button>
          </div>
          <div className="sm-columns">
            <div className="sm-orders">
              <h3>
                {done ? 'Completed orders' : 'Incoming orders'}
                <span>{done ? '9:51' : '9:41'} AM</span>
              </h3>
              <ul key={String(done)}>
                {tickets.map(({ channel, item, qty, amount }, i) => (
                  <li key={channel}>
                    <span aria-hidden>{channelIcons[i]}</span>
                    <div>
                      {channel}
                      <small>
                        {qty} × {item}
                      </small>
                    </div>
                    <b>{formatPeso(amount)}</b>
                    {done && <Check size={18} />}
                  </li>
                ))}
              </ul>
              <p>
                {done
                  ? 'Your team handed over the online orders and collected the counter payment.'
                  : 'The latte order starts in Messenger. After checkout on your site, it appears alongside walk-in orders.'}
              </p>
            </div>
            <div className="sm-assistant" id="manager">
              <h3>
                <Image src="/assistant/owl-96.webp" alt="" width={38} height={38} unoptimized />
                Ask AI Manager
              </h3>
              <div className="sm-promptbar" role="group" aria-label="Choose a sample question">
                {prompts.map(([label], index) => (
                  <button key={label} aria-pressed={index === view} onClick={() => show(index)}>
                    {label}
                  </button>
                ))}
              </div>
              <div aria-live="polite" aria-atomic="true" className="sm-response">
                <div key={view + '-' + done + '-' + availability}>
                  <p className="sm-prompt" lang="fil">
                    {prompts[view][1]}
                  </p>
                  {view === 0 ? (
                    <>
                      <div className="sm-sales">
                        <strong>{data.sales}</strong>
                        <b>
                          <ArrowUpRight size={17} />
                          {data.change}%
                        </b>{' '}
                        vs yesterday
                      </div>
                      <p>
                        {data.orders} completed orders · {data.average} per order
                      </p>
                      <p>
                        {done
                          ? 'Five orders added ' +
                            data.batch +
                            ' to your ' +
                            opening.sales +
                            ' in sales. The last three lattes used up the milk.'
                          : 'Five orders are still in the queue. Skip ahead to see what changes after the rush.'}
                      </p>
                    </>
                  ) : view === 1 ? (
                    <ol>
                      {data.bestsellers.map(({ name, sold }) => (
                        <li key={name}>
                          {name}
                          <b>{sold} sold</b>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <>
                      <div className="sm-stock">
                        <Coffee />
                        Fresh milk <b>{data.milk} ml</b>
                      </div>
                      <p>
                        {!done
                          ? 'The three lattes in the queue need all 600 ml. Ask your team to restock.'
                          : availability === 'sold'
                            ? 'Iced latte is marked sold out. Customers can see it on the sample menu, but can’t order it.'
                            : availability === 'review'
                              ? 'Mark iced latte as sold out on the sample menu until you make it available again?'
                              : 'Ubos na ang gatas. You can pause latte orders until your team restocks.'}
                      </p>
                    </>
                  )}
                </div>
              </div>
              <div className="sm-next">
                {!done ? (
                  <button onClick={advance} className="sm-button">
                    Skip ahead 10 minutes <FastForward size={17} />
                  </button>
                ) : view !== 2 ? (
                  <button className="sm-button" onClick={() => show(2)}>
                    Check stock <ArrowRight size={17} />
                  </button>
                ) : availability === 'sold' ? (
                  <button className="sm-button" onClick={replay}>
                    Replay demo <RotateCcw size={17} />
                  </button>
                ) : availability === 'review' ? (
                  <>
                    <button className="sm-button sm-secondary" onClick={() => decide('available')}>
                      Cancel
                    </button>
                    <button className="sm-button" onClick={() => decide('sold')}>
                      Confirm
                    </button>
                  </>
                ) : (
                  <button className="sm-button" onClick={() => decide('review')}>
                    Mark latte sold out <ArrowRight size={17} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
