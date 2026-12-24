import { useCallback, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import type { OpenLab } from '../shared/api.ts'
import { Bench } from './bench.ts'
import { Consoles } from './Consoles.tsx'
import { NetworkMap } from './NetworkMap.tsx'
import { usePlayback } from './playback.ts'
import { TicketPanel } from './TicketPanel.tsx'

const MIN_CONSOLE = 120
const MIN_MAP = 220

export function Workspace({ lab, onLeave, onReopen, onProblem }: {
  lab: OpenLab
  onLeave(): void
  onReopen(): void
  onProblem(error: unknown): void
}) {
  const [bench] = useState(() => new Bench(lab))
  const [tabs, setTabs] = useState<string[]>([])
  const [active, setActive] = useState<string>()
  const playback = usePlayback()
  const { show } = playback

  const connect = useCallback((device: string) => {
    setTabs((open) => (open.includes(device) ? open : [...open, device]))
    setActive(device)
  }, [])

  const close = (device: string) => {
    const rest = tabs.filter((id) => id !== device)
    setTabs(rest)
    if (active === device) setActive(rest[Math.max(0, tabs.indexOf(device) - 1)])
  }

  const showRef = useRef(show)
  showRef.current = show
  const type = useCallback(
    (device: string, keys: string): string => {
      const { output, captures } = bench.type(device, keys)
      if (captures.length) showRef.current(captures)
      bench.saved().catch(onProblem)
      return output
    },
    [bench, onProblem],
  )

  // The bar between the map and the consoles.
  const stage = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(() => Math.round(Math.min(290, window.innerHeight * 0.4)))
  const resize = (wanted: number) => {
    const room = stage.current!.clientHeight - MIN_MAP
    setHeight(Math.max(MIN_CONSOLE, Math.min(wanted, room)))
  }
  const drag = (event: PointerEvent) => {
    if (event.buttons) resize(stage.current!.getBoundingClientRect().bottom - event.clientY)
  }
  const nudge = (event: KeyboardEvent) => {
    if (event.key === 'ArrowUp') resize(height + 24)
    if (event.key === 'ArrowDown') resize(height - 24)
  }

  return (
    <div className="workspace">
      <TicketPanel lab={lab} bench={bench} onLeave={onLeave} onReopen={onReopen} onProblem={onProblem} />
      <div className="stage" ref={stage} style={{ gridTemplateRows: `minmax(0, 1fr) auto ${height}px` }}>
        <NetworkMap lab={lab} open={tabs} active={active} onConnect={connect} onProblem={onProblem} playback={playback} />
        <div
          className="divider"
          role="separator"
          aria-label="Console height"
          aria-orientation="horizontal"
          aria-valuenow={height}
          aria-valuemin={MIN_CONSOLE}
          tabIndex={0}
          onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
          onPointerMove={drag}
          onKeyDown={nudge}
        />
        <Consoles tabs={tabs} active={active} bench={bench} onSelect={setActive} onClose={close} onType={type} />
      </div>
    </div>
  )
}
