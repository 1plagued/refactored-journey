import { useCallback, useEffect, useRef, useState } from 'react'
import type { Tier } from '@packetfall/engine'
import type { LabSummary, OpenLab } from '../shared/api.ts'
import { api, message } from './api.ts'
import { TicketList } from './TicketList.tsx'
import { Workspace } from './Workspace.tsx'

export function App() {
  const [labs, setLabs] = useState<LabSummary[]>()
  const [lab, setLab] = useState<OpenLab>()
  /** Counts openings, so starting over gets a fresh network and fresh consoles. */
  const [opening, setOpening] = useState(0)
  /** Tickets that came in while the app was open and haven't been looked at. */
  const [unread, setUnread] = useState<string[]>([])
  /** The one to announce over an open ticket. */
  const [arrival, setArrival] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const report = useCallback((error: unknown) => setProblem(message(error)), [])

  const open = useCallback(
    async (id: string) => {
      try {
        setLab(await api.openLab(id))
        setOpening((n) => n + 1)
        setUnread((ids) => ids.filter((other) => other !== id))
        setArrival(undefined)
        setProblem(undefined)
      } catch (error) {
        report(error)
      }
    },
    [report],
  )

  const onScreen = useRef<string>(undefined)
  onScreen.current = lab?.id

  // Labs that were already broken the last time we looked. Any other broken lab is a new ticket.
  const known = useRef<Set<string>>(undefined)
  const refresh = useCallback(async () => {
    try {
      const now = await api.listLabs()
      const broken = now.filter((l) => l.status !== 'healthy').map((l) => l.id)
      const fresh = known.current ? broken.filter((id) => !known.current!.has(id) && id !== lab?.id) : []
      known.current = new Set(broken)
      setLabs(now)
      if (fresh.length) {
        setUnread((ids) => [...fresh, ...ids])
        setArrival(fresh[0])
      }
      if (!lab) return
      // The agent may have broken this network, written its ticket or given a hint.
      const { broken: isBroken, title, ticket, hints } = await api.openLab(lab.id)
      if (onScreen.current !== lab.id) return
      if (isBroken !== lab.broken) await open(lab.id)
      else setLab((current) => current && { ...current, title, ticket, hints })
    } catch (error) {
      report(error)
    }
  }, [lab?.id, lab?.broken, open, report])

  useEffect(() => void refresh(), [refresh])
  useEffect(() => {
    const stop = api.onLabsChanged(() => void refresh())
    // In case a change was missed, for example while the computer slept.
    window.addEventListener('focus', refresh)
    return () => {
      stop()
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])

  const create = async (tier?: Tier) => {
    try {
      const id = await api.newLab(tier)
      known.current?.add(id)
      await open(id)
    } catch (error) {
      report(error)
    }
  }

  const leave = () => {
    setLab(undefined)
    setArrival(undefined)
  }

  useEffect(() => {
    document.title = lab ? `${lab.title} - Packetfall` : 'Packetfall'
  }, [lab])

  const arrived = lab && labs?.find((l) => l.id === arrival)
  return (
    <>
      {problem && (
        <div className="notice problem" role="alert">
          <span>{problem}</span>
          <button onClick={() => setProblem(undefined)}>Dismiss</button>
        </div>
      )}
      {arrived && (
        <div className="notice" role="status">
          <span>
            New ticket: <strong>{arrived.title}</strong>
          </span>
          <span>
            <button onClick={() => open(arrived.id)}>Open it</button>
            <button className="quiet" onClick={() => setArrival(undefined)}>
              Later
            </button>
          </span>
        </div>
      )}
      {lab ? (
        <Workspace key={opening} lab={lab} onLeave={leave} onReopen={() => open(lab.id)} onProblem={report} />
      ) : (
        <TicketList labs={labs} unread={unread} onCreate={create} onOpen={open} onProblem={report} />
      )}
    </>
  )
}
