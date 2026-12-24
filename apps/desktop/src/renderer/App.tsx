import { useCallback, useEffect, useState } from 'react'
import type { OpenLab } from '../shared/api.ts'
import { api, message } from './api.ts'
import { TicketList } from './TicketList.tsx'
import { Workspace } from './Workspace.tsx'

export function App() {
  const [lab, setLab] = useState<OpenLab>()
  /** Counts openings, so starting over gets a fresh network and fresh consoles. */
  const [opening, setOpening] = useState(0)
  const [problem, setProblem] = useState<string>()
  const report = useCallback((error: unknown) => setProblem(message(error)), [])

  const open = useCallback(
    async (id: string) => {
      try {
        setLab(await api.openLab(id))
        setOpening((n) => n + 1)
        setProblem(undefined)
      } catch (error) {
        report(error)
      }
    },
    [report],
  )

  useEffect(() => {
    document.title = lab ? `${lab.title} - Packetfall` : 'Packetfall'
  }, [lab])

  return (
    <>
      {problem && (
        <div className="problem" role="alert">
          <span>{problem}</span>
          <button onClick={() => setProblem(undefined)}>Dismiss</button>
        </div>
      )}
      {lab ? (
        <Workspace key={opening} lab={lab} onLeave={() => setLab(undefined)} onReopen={() => open(lab.id)} onProblem={report} />
      ) : (
        <TicketList onOpen={open} onProblem={report} />
      )}
    </>
  )
}
