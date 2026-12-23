import Image from 'next/image'
import { ArrowDown, ChartNoAxesCombined, Milk, MessagesSquare } from 'lucide-react'
import { Cta } from './controls'

const problems = [
  {
    icon: MessagesSquare,
    title: 'An order gets buried in Messenger.',
    detail:
      'Let customers order in chat and check out on your site. Your team sees the order alongside walk-ins.',
  },
  {
    icon: Milk,
    title: 'No milk left. Still taking latte orders.',
    detail:
      'Link milk to your latte recipe to track stock. Mark lattes sold out from your phone until you restock.',
  },
  {
    icon: ChartNoAxesCombined,
    title: 'You keep asking the cashier for totals.',
    detail: 'Ask AI Manager for today’s sales while your team keeps serving customers.',
  },
]

export function StoreDay() {
  return (
    <section className="sm-day sm-wrap" aria-labelledby="sm-day-title">
      <h2 id="sm-day-title">
        Still running your store from the <span>group chat?</span>
      </h2>
      <div className="sm-rush">
        <Image
          src="/landing/photos/morning-rush.webp"
          fill
          alt="A barista pouring milk into iced coffee during the morning rush"
          unoptimized
        />
        <div lang="fil" role="group" aria-label="Halimbawa ng group chat">
          <p>Nakita n’yo ’yung order sa FB?</p>
          <p>Boss, ubos na po ang gatas.</p>
          <p>Magkano na ang benta natin?</p>
        </div>
      </div>
      <div className="sm-fixes">
        <ul>
          {problems.map(({ icon: Icon, title, detail }) => (
            <li key={title}>
              <Icon aria-hidden size={25} strokeWidth={1.8} />
              <div>
                <h3>{title}</h3>
                <p>{detail}</p>
              </div>
            </li>
          ))}
        </ul>
        <Cta location="store-day" href="#demo" secondary>
          See the morning rush <ArrowDown size={18} />
        </Cta>
      </div>
    </section>
  )
}
