import type { DeviceConfig, Link } from '@packetfall/engine'

export interface Point {
  x: number
  y: number
}

const COLUMN = 190
const ROW = 150

const RANK = { router: 0, switch: 1, host: 2 }

/**
 * Place devices as a tree: routers along the top, and everything else under whatever connects it
 * to a router. A network with no routers hangs from its busiest switch.
 */
export function layout(devices: DeviceConfig[], links: Link[]): Map<string, Point> {
  const neighbors = new Map(devices.map((d) => [d.id, new Set<string>()]))
  for (const { a, b } of links) {
    neighbors.get(a.device)!.add(b.device)
    neighbors.get(b.device)!.add(a.device)
  }
  const children = new Map(devices.map((d) => [d.id, [] as string[]]))
  const seen = new Set<string>()
  const roots: string[] = []

  const grow = (starts: string[]) => {
    const queue = [...starts]
    for (const id of starts) seen.add(id)
    roots.push(...starts)
    for (let id = queue.shift(); id; id = queue.shift()) {
      for (const next of neighbors.get(id)!) {
        if (seen.has(next)) continue
        seen.add(next)
        children.get(id)!.push(next)
        queue.push(next)
      }
    }
  }

  grow(devices.filter((d) => d.kind === 'router').map((d) => d.id))
  const rest = [...devices].sort(
    (x, y) => RANK[x.kind] - RANK[y.kind] || neighbors.get(y.id)!.size - neighbors.get(x.id)!.size,
  )
  for (const { id } of rest) if (!seen.has(id)) grow([id])

  const points = new Map<string, Point>()
  let column = 0
  const place = (id: string, depth: number): number => {
    const below = children.get(id)!.map((child) => place(child, depth + 1))
    const x = below.length ? (below[0]! + below.at(-1)!) / 2 : COLUMN * column++
    points.set(id, { x, y: depth * ROW })
    return x
  }
  for (const root of roots) place(root, 0)
  return points
}
