import { useState } from 'react'
import type { Grade } from '@packetfall/store'
import type { OpenLab } from '../shared/api.ts'
import { api } from './api.ts'
import type { Bench } from './bench.ts'

const HINTS = 3

export function TicketPanel({ lab, bench, onLeave, onReopen, onProblem }: {
  lab: OpenLab
  bench: Bench
  onLeave(): void
  onReopen(): void
  onProblem(error: unknown): void
}) {
  const [grade, setGrade] = useState<Grade>()
  // Hints come from the button here or from your agent. They only ever add up, so the longer list is the newer one.
  const [asked, setAsked] = useState(lab.hints)
  const hints = asked.length > lab.hints.length ? asked : lab.hints
  const [confirming, setConfirming] = useState(false)

  /** Anything that reads or replaces the saved network has to wait for the last change to land. */
  const after = (work: () => Promise<void>) => () => void bench.saved().then(work).catch(onProblem)

  const check = after(async () => setGrade(await api.grade(lab.id)))
  const hint = after(async () => setAsked(await api.nextHint(lab.id)))
  const leave = after(async () => onLeave())
  const startOver = after(async () => {
    await api.resetLab(lab.id)
    onReopen()
  })

  return (
    <aside className="ticket" aria-label="Ticket">
      <button className="quiet back" onClick={leave}>
        All tickets
      </button>
      <h1>{lab.title}</h1>
      <p className="report">{lab.ticket || 'Nothing is broken here. Have a look around.'}</p>

      <button className="primary" onClick={check}>
        Check my fix
      </button>
      <div aria-live="polite">
        {grade && (
          <div className={`grade ${grade.solved ? 'solved' : 'open'}`}>
            <strong>{grade.solved ? 'Fixed' : 'Not yet'}</strong>
            <p>
              {grade.passing} of {grade.total} connections work.
            </p>
            {grade.failing.length > 0 && (
              <ul>
                {grade.failing.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            {grade.cause && <p className="cause">{grade.cause}</p>}
          </div>
        )}
      </div>

      {lab.broken && (
        <section className="hints" aria-label="Hints">
          {hints.length > 0 && (
            <ol>
              {hints.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ol>
          )}
          {hints.length < HINTS && !grade?.solved && (
            <button onClick={hint}>{hints.length ? 'Another hint' : 'Give me a hint'}</button>
          )}
        </section>
      )}

      <footer>
        {confirming ? (
          <div className="confirm">
            <p>Undo every change you made in this lab?</p>
            <button onClick={startOver}>Start over</button>
            <button className="quiet" onClick={() => setConfirming(false)}>
              Keep my changes
            </button>
          </div>
        ) : (
          <button className="quiet" onClick={() => setConfirming(true)}>
            Start over
          </button>
        )}
        <p className="lab-id">
          Lab id for your agent
          <code>{lab.id}</code>
        </p>
      </footer>
    </aside>
  )
}
