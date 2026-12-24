import { shortInterface } from '@packetfall/engine'
import type { Crossing, DeviceConfig, Link } from '@packetfall/engine'
import { ControlButton, Controls, Handle, Position, ReactFlow, useInternalNode, useNodesState } from '@xyflow/react'
import type { Edge, EdgeProps, Node, NodeProps, ReactFlowInstance } from '@xyflow/react'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import type { Positions } from '@packetfall/store'
import type { OpenLab } from '../shared/api.ts'
import { api } from './api.ts'
import { Faceplate } from './Faceplate.tsx'
import { layout } from './layout.ts'
import type { Point } from './layout.ts'
import { TICK_MS } from './playback.ts'
import type { Playback } from './playback.ts'

type DeviceNode = Node<{ device: DeviceConfig; cabled: string[]; state: 'active' | 'open' | undefined }, 'device'>
type CableEdge = Edge<{ link: Link; offset: number }, 'cable'>

const SIZE = { width: 128, height: 74 }
/** Where cables plug in: the middle of the faceplate, measured from the corner of the device. */
const PLUG = { x: 64, y: 26 }
const FIT = { padding: '24px', maxZoom: 1.25 } as const
const Wire = createContext<Crossing[]>([])

function DeviceView({ data: { device, cabled, state } }: NodeProps<DeviceNode>) {
  return (
    <div className="device" data-state={state} title={device.label}>
      <Handle type="source" position={Position.Top} isConnectable={false} />
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <Faceplate device={device} cabled={cabled} />
      <span className="tape">{device.id}</span>
    </div>
  )
}

/** Where to write a port name: just outside the device, on the cable heading towards `to`. */
function besideDevice(plug: Point, to: Point): Point {
  const dx = to.x - plug.x
  const dy = to.y - plug.y
  const length = Math.hypot(dx, dy) || 1
  const sideways = dx ? (SIZE.width / 2) * (length / Math.abs(dx)) : Infinity
  const upright = dy ? (dy > 0 ? SIZE.height - PLUG.y : PLUG.y) * (length / Math.abs(dy)) : Infinity
  const at = Math.min(Math.min(sideways, upright) + 14, length / 2)
  return { x: plug.x + (dx / length) * at, y: plug.y + (dy / length) * at }
}

function CableView({ source, target, data }: EdgeProps<CableEdge>) {
  const a = useInternalNode(source)
  const b = useInternalNode(target)
  const crossings = useContext(Wire)
  if (!a || !b || !data) return null
  const { link, offset } = data

  const plug = (node: typeof a): Point => ({
    x: node.internals.positionAbsolute.x + PLUG.x,
    y: node.internals.positionAbsolute.y + PLUG.y,
  })
  const [p, q] = [plug(a), plug(b)]
  // Two cables between the same devices run side by side.
  const length = Math.hypot(q.x - p.x, q.y - p.y) || 1
  const shift = { x: (-(q.y - p.y) / length) * offset, y: ((q.x - p.x) / length) * offset }
  const moved = (point: Point): Point => ({ x: point.x + shift.x, y: point.y + shift.y })
  // Devices are drawn on top, so cables and packets slip in behind the faceplate.
  const [start, end] = [moved(p), moved(q)]
  const [startLabel, endLabel] = [moved(besideDevice(p, q)), moved(besideDevice(q, p))]

  const moving = crossings.filter(
    ({ from }) =>
      (from.device === link.a.device && from.iface === link.a.iface) || (from.device === link.b.device && from.iface === link.b.iface),
  )
  return (
    <g className="cable" data-live={moving.length > 0 || undefined}>
      <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
      <text x={startLabel.x} y={startLabel.y}>{shortInterface(link.a.iface)}</text>
      <text x={endLabel.x} y={endLabel.y}>{shortInterface(link.b.iface)}</text>
      {moving.map(({ tick, from, kind }) => {
        const [here, there] = from.device === link.a.device && from.iface === link.a.iface ? [start, end] : [end, start]
        const path = { '--x1': `${here.x}px`, '--y1': `${here.y}px`, '--x2': `${there.x}px`, '--y2': `${there.y}px`, '--tick': `${TICK_MS}ms` }
        return <circle key={`${tick}-${from.device}`} className={`packet ${kind}`} r={6} style={path as CSSProperties} />
      })}
    </g>
  )
}

const nodeTypes = { device: DeviceView }
const edgeTypes = { cable: CableView }

function cables(links: Link[]): CableEdge[] {
  const pair = ({ a, b }: Link) => [a.device, b.device].sort().join(' ')
  return links.map((link, i) => {
    const together = links.filter((other) => pair(other) === pair(link))
    // Measure the offset the same way round for every cable in the bundle.
    const turned = link.a.device > link.b.device ? -1 : 1
    const offset = (together.indexOf(link) - (together.length - 1) / 2) * 34 * turned
    return { id: `cable-${i}`, type: 'cable', source: link.a.device, target: link.b.device, data: { link, offset } }
  })
}

export function NetworkMap({ lab, open, active, onConnect, onProblem, playback }: {
  lab: OpenLab
  open: string[]
  active: string | undefined
  onConnect(device: string): void
  onProblem(error: unknown): void
  playback: Playback
}) {
  const planned = useMemo(() => layout(lab.devices, lab.links), [lab])
  const [nodes, setNodes, onNodesChange] = useNodesState<DeviceNode>(
    useMemo(() => {
      return lab.devices.map((device) => ({
        id: device.id,
        type: 'device',
        position: lab.positions[device.id] ?? planned.get(device.id)!,
        ...SIZE,
        ariaLabel: `${device.id}, ${device.label ?? device.kind}. Press Enter to open its console.`,
        data: {
          device,
          cabled: lab.links.flatMap(({ a, b }) => [a, b]).filter((end) => end.device === device.id).map((end) => end.iface),
          state: undefined,
        },
      }))
    }, [lab, planned]),
  )
  const edges = useMemo(() => cables(lab.links), [lab])
  const shown = useMemo(
    () => nodes.map((n) => ({ ...n, data: { ...n.data, state: n.id === active ? ('active' as const) : open.includes(n.id) ? ('open' as const) : undefined } })),
    [nodes, active, open],
  )

  // Keep the whole network in view as the window changes, until the player moves the map themselves.
  const canvas = useRef<HTMLDivElement>(null)
  const flow = useRef<ReactFlowInstance<DeviceNode, CableEdge>>(undefined)
  const moved = useRef(false)
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      // Wait a frame, so the map has measured its new size before it fits to it.
      if (!moved.current) requestAnimationFrame(() => void flow.current?.fitView(FIT))
    })
    observer.observe(canvas.current!)
    return () => observer.disconnect()
  }, [])

  const [placed, setPlaced] = useState<Positions>(lab.positions)
  const place = (positions: Positions) => {
    setPlaced(positions)
    api.savePositions(lab.id, positions).catch(onProblem)
  }
  const tidy = () => {
    setNodes((now) => now.map((n) => ({ ...n, position: planned.get(n.id)! })))
    place({})
    moved.current = false
    requestAnimationFrame(() => void flow.current?.fitView(FIT))
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const id = (event.target as HTMLElement).closest('.react-flow__node')?.getAttribute('data-id')
    if (!id) return
    // The console takes focus right away, and would otherwise receive this key too.
    event.preventDefault()
    onConnect(id)
  }

  return (
    <section className="map" aria-label="Network map" onKeyDown={onKeyDown}>
      <div className="canvas" ref={canvas}>
        <Wire.Provider value={playback.crossings}>
          <ReactFlow<DeviceNode, CableEdge>
            onInit={(instance) => (flow.current = instance)}
            onMoveStart={(event) => (moved.current ||= event !== null)}
            nodes={shown}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeClick={(_event, node) => onConnect(node.id)}
            onNodeDragStop={(_event, { id, position }) =>
              place({ ...placed, [id]: { x: Math.round(position.x), y: Math.round(position.y) } })
            }
            nodesConnectable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            nodesFocusable
            deleteKeyCode={null}
            zoomOnDoubleClick={false}
            fitView
            fitViewOptions={FIT}
            minZoom={0.3}
            maxZoom={2}
          >
            <Controls showInteractive={false} position="top-right" fitViewOptions={FIT} onFitView={() => (moved.current = false)}>
              {Object.keys(placed).length > 0 && (
                <ControlButton onClick={tidy} title="Tidy up the map" aria-label="Tidy up the map">
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M6 1h4v4H8.75v2.25H13V11h1.5v4h-4v-4h1V8.75h-7V11h1v4h-4v-4H3V7.25h4.25V5H6z" />
                  </svg>
                </ControlButton>
              )}
            </Controls>
          </ReactFlow>
        </Wire.Provider>
      </div>
      <PlaybackBar playback={playback} />
    </section>
  )
}

const KINDS = { arp: 'ARP', ping: 'Ping', reply: 'Reply', error: 'Error' }

function PlaybackBar({ playback: { captures, index, capture, play, close } }: { playback: Playback }) {
  if (!capture) return <p className="playback empty">Ping something to watch its packets cross the network.</p>
  const kinds = (Object.keys(KINDS) as (keyof typeof KINDS)[]).filter((kind) => capture.crossings.some((c) => c.kind === kind))
  return (
    <div className="playback" role="group" aria-label="Packet playback">
      <span className="route">
        {capture.from} to {capture.to}
      </span>
      {captures.length > 1 && (
        <span className="picker">
          <button aria-label="Earlier packet" disabled={index === 0} onClick={() => play(index - 1)}>
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M6.5 2L3.5 5l3 3" /></svg>
          </button>
          Packet {index + 1} of {captures.length}
          <button aria-label="Later packet" disabled={index === captures.length - 1} onClick={() => play(index + 1)}>
            <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 2l3 3-3 3" /></svg>
          </button>
        </span>
      )}
      {kinds.length ? (
        <>
          <button onClick={() => play(index)}>Replay</button>
          <span className="legend">
            {kinds.map((kind) => (
              <span key={kind} className={kind}>
                {KINDS[kind]}
              </span>
            ))}
          </span>
        </>
      ) : (
        <span>Nothing left {capture.from}.</span>
      )}
      <button className="quiet" onClick={close}>
        Hide
      </button>
    </div>
  )
}
