import type { Capture, Crossing } from '@packetfall/engine'
import { useEffect, useMemo, useState } from 'react'

/** How long a packet takes to cross one cable on screen. */
export const TICK_MS = 190
/** Broadcast storms would play for minutes. This is enough to see one. */
const LAST_TICK = 40

export interface Playback {
  captures: Capture[]
  index: number
  capture: Capture | undefined
  /** Frames on the wire right now. */
  crossings: Crossing[]
  tick: number
  show(captures: Capture[]): void
  /** Play one of the captures from the start. */
  play(index: number): void
  close(): void
}

/** Plays back the packets from the last command, one cable at a time. */
export function usePlayback(): Playback {
  const [captures, show] = useState<Capture[]>([])
  const [index, setIndex] = useState(0)
  const [tick, setTick] = useState(0)
  const capture = captures[index]
  const end = Math.min(capture?.crossings.at(-1)?.tick ?? 0, LAST_TICK)

  useEffect(() => {
    if (tick === 0 || tick > end) return
    const timer = setTimeout(() => setTick(tick + 1), TICK_MS)
    return () => clearTimeout(timer)
  }, [tick, end, capture])

  const crossings = useMemo(() => capture?.crossings.filter((c) => c.tick === tick) ?? [], [capture, tick])
  const play = (next: number) => {
    setIndex(next)
    setTick(1)
  }
  return {
    captures,
    index,
    capture,
    crossings,
    tick,
    show: (next) => {
      show(next)
      // The last packet has every ARP entry it needs, so it shows the clean path.
      play(next.length - 1)
    },
    play,
    close: () => show([]),
  }
}
