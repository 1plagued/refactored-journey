import { useState } from 'react'
import type { Tier } from '@packetfall/engine'
import type { LabSummary } from '../shared/api.ts'
import { AgentSetup } from './AgentSetup.tsx'
import { Updates } from './Updates.tsx'

const LEVELS: { tier?: Tier; name: string; about: string }[] = [
  { name: 'Anything', about: 'Could be any fault' },
  { tier: 1, name: 'Tier 1', about: 'Links and gateways' },
  { tier: 2, name: 'Tier 2', about: 'VLANs and masks' },
  { tier: 3, name: 'Tier 3', about: 'Routing' },
]

const STATUS = { broken: 'Open', solved: 'Fixed', healthy: 'Not broken yet' }

export function TicketList({ labs, unread, onCreate, onOpen, onProblem }: {
  labs: LabSummary[] | undefined
  unread: string[]
  onCreate(tier?: Tier): Promise<void>
  onOpen(id: string): void
  onProblem(error: unknown): void
}) {
  const [busy, setBusy] = useState(false)

  const create = async (tier?: Tier) => {
    setBusy(true)
    await onCreate(tier)
    setBusy(false)
  }

  return (
    <main className="desk">
      <header>
        <h1>Packetfall</h1>
        <p>Something is broken. Find it, fix it, close the ticket.</p>
      </header>

      <section aria-labelledby="new-ticket">
        <h2 id="new-ticket">New ticket</h2>
        <div className="levels">
          {LEVELS.map(({ tier, name, about }) => (
            <button key={name} disabled={busy} onClick={() => create(tier)}>
              <strong>{name}</strong>
              <span>{about}</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="your-tickets">
        <h2 id="your-tickets">Your tickets</h2>
        {labs?.length === 0 && <p className="empty">No tickets yet. Start one above, or ask your agent to make one.</p>}
        <ul className="tickets">
          {labs?.map((lab) => (
            <li key={lab.id}>
              <button onClick={() => onOpen(lab.id)}>
                <span className={`status ${lab.status}`}>{STATUS[lab.status]}</span>
                <span className="title">
                  {lab.title}
                  {unread.includes(lab.id) && <span className="new">New</span>}
                </span>
                {lab.hintsUsed > 0 && <span className="hints-used">{lab.hintsUsed === 1 ? '1 hint' : `${lab.hintsUsed} hints`}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <AgentSetup onProblem={onProblem} />
      <Updates onProblem={onProblem} />
    </main>
  )
}
