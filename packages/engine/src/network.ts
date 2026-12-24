import { inSubnet, networkOf, prefixLength } from './ip.ts'
import { getDevice, getInterface, peerOf } from './model.ts'
import type { DeviceConfig, Endpoint, InterfaceConfig, NetworkConfig } from './model.ts'

const BROADCAST = 'ffff.ffff.ffff'
/** Far more than any loop-free lab needs. Going past it means frames are circling. */
const STORM_LIMIT = 5000
/** Enough for one whole ping or traceroute command. */
const CAPTURE_LIMIT = 20
/** Cisco routers and most hosts start here or higher. High enough for any lab. */
const DEFAULT_TTL = 128

interface ArpPayload {
  type: 'arp'
  op: 'request' | 'reply'
  senderIp: string
  senderMac: string
  targetIp: string
}

interface IpPayload {
  type: 'ip'
  src: string
  dst: string
  ttl: number
  icmp: 'echo' | 'reply' | 'ttl-exceeded' | 'unreachable'
  /** Ties replies and errors back to the ping that caused them. */
  probe: number
}

interface Frame {
  src: string
  dst: string
  /** 802.1Q tag. Only set on a trunk. */
  vlan?: number
  payload: ArpPayload | IpPayload
}

export interface TraceEvent {
  /** Order of events. The UI plays these back. */
  step: number
  device: string
  iface?: string
  action: 'send' | 'receive' | 'learn' | 'flood' | 'forward' | 'route' | 'drop' | 'storm'
  detail: string
}

export type ProbeResult =
  | { status: 'reply' | 'unreachable' | 'ttl-exceeded'; from: string }
  | { status: 'timeout' | 'no-route' }

/** One frame going down one cable. Frames with the same tick are in flight together. */
export interface Crossing {
  tick: number
  from: Endpoint
  to: Endpoint
  kind: 'arp' | 'ping' | 'reply' | 'error'
}

/** Everything one probe did, so a client can play it back. */
export interface Capture {
  from: string
  to: string
  result: ProbeResult
  trace: TraceEvent[]
  crossings: Crossing[]
}

export interface Route {
  source: 'connected' | 'static' | 'gateway'
  network: string
  mask: string
  iface: string
  nextHop?: string
}

export interface MacEntry {
  vlan: number
  mac: string
  iface: string
}

interface Runtime {
  arp: Map<string, { mac: string; iface: string }>
  macs: Map<string, MacEntry>
  /** Packets a host is holding while it waits for an ARP reply. */
  waiting: { nextHop: string; iface: string; packet: IpPayload }[]
}

function kindOf({ payload }: Frame): Crossing['kind'] {
  if (payload.type === 'arp') return 'arp'
  return payload.icmp === 'echo' ? 'ping' : payload.icmp === 'reply' ? 'reply' : 'error'
}

/**
 * A running network. Config is the saved truth; ARP and MAC tables are learned here and
 * thrown away. Time does not pass: each probe runs until no frame is left in flight.
 */
export class Network {
  config: NetworkConfig
  trace: TraceEvent[] = []
  /** The latest probes, oldest first. */
  captures: Capture[] = []
  #runtime = new Map<string, Runtime>()
  #queue: { tick: number; device: string; iface: string; frame: Frame }[] = []
  #crossings: Crossing[] = []
  #tick = 0
  #results = new Map<number, ProbeResult>()
  #nextProbe = 1
  #step = 0

  constructor(config: NetworkConfig) {
    this.config = config
    for (const device of config.devices) {
      this.#runtime.set(device.id, { arp: new Map(), macs: new Map(), waiting: [] })
    }
  }

  device(id: string): DeviceConfig {
    return getDevice(this.config, id)
  }

  /** Up means: not shut down, cabled, and the far end is not shut down either. */
  isUp(deviceId: string, ifaceName: string): boolean {
    if (getInterface(this.device(deviceId), ifaceName).shutdown) return false
    const peer = peerOf(this.config, deviceId, ifaceName)
    return !!peer && !getInterface(this.device(peer.device), peer.iface).shutdown
  }

  arpTable(deviceId: string): { ip: string; mac: string; iface: string }[] {
    return [...this.#state(deviceId).arp].map(([ip, entry]) => ({ ip, ...entry }))
  }

  macTable(deviceId: string): MacEntry[] {
    const device = this.device(deviceId)
    return [...this.#state(deviceId).macs.values()].filter((entry) => this.#canCarry(device, entry.iface, entry.vlan))
  }

  clearTables(deviceId: string): void {
    const state = this.#state(deviceId)
    state.arp.clear()
    state.macs.clear()
  }

  /** Routes that are usable right now, most specific first. */
  routes(deviceId: string): Route[] {
    const device = this.device(deviceId)
    if (device.kind === 'switch') return []
    const connected: Route[] = device.interfaces
      .filter((i) => i.ip && i.mask && this.isUp(deviceId, i.name))
      .map((i) => ({ source: 'connected', network: networkOf(i.ip!, i.mask!), mask: i.mask!, iface: i.name }))
    const via = (nextHop: string) => connected.find((r) => inSubnet(nextHop, r.network, r.mask))
    const others: Route[] = []
    for (const route of device.routes ?? []) {
      const out = via(route.nextHop)
      if (out) others.push({ source: 'static', ...route, iface: out.iface })
    }
    if (device.kind === 'host' && device.gateway) {
      const out = via(device.gateway)
      if (out) {
        others.push({ source: 'gateway', network: '0.0.0.0', mask: '0.0.0.0', nextHop: device.gateway, iface: out.iface })
      }
    }
    // The sort is stable, so a connected route beats a static one with the same prefix.
    return [...connected, ...others].sort((x, y) => prefixLength(y.mask)! - prefixLength(x.mask)!)
  }

  /** Send one echo request and run the network until it goes quiet. */
  probe(from: string, to: string, ttl = DEFAULT_TTL): ProbeResult {
    this.trace = []
    this.#crossings = []
    this.#step = 0
    this.#tick = 0
    const result = this.#probe(from, to, ttl)
    this.captures.push({ from, to, result, trace: this.trace, crossings: this.#crossings })
    if (this.captures.length > CAPTURE_LIMIT) this.captures.shift()
    return result
  }

  #probe(from: string, to: string, ttl: number): ProbeResult {
    const device = this.device(from)
    const id = this.#nextProbe++
    if (this.#owns(device, to)) return { status: 'reply', from: to }
    const route = this.#lookup(device, to)
    if (!route) {
      this.#log(from, undefined, 'drop', `no route to ${to}`)
      return { status: 'no-route' }
    }
    const src = getInterface(device, route.iface).ip!
    this.#sendIp(device, { type: 'ip', src, dst: to, ttl, icmp: 'echo', probe: id })
    this.#run()
    const result = this.#results.get(id) ?? { status: 'timeout' as const }
    this.#results.clear()
    return result
  }

  ping(from: string, to: string, count = 5): ProbeResult[] {
    return Array.from({ length: count }, () => this.probe(from, to))
  }

  /** Raise the TTL one hop at a time, the way traceroute does. */
  traceroute(from: string, to: string, maxHops = 10): ProbeResult[] {
    const hops: ProbeResult[] = []
    for (let ttl = 1; ttl <= maxHops; ttl++) {
      let hop = this.probe(from, to, ttl)
      // The first try can be lost while a router waits on ARP, so ask again.
      if (hop.status === 'timeout') hop = this.probe(from, to, ttl)
      hops.push(hop)
      if (hop.status !== 'timeout' && hop.status !== 'ttl-exceeded') break
    }
    return hops
  }

  #state(id: string): Runtime {
    const state = this.#runtime.get(id)
    if (!state) throw new Error(`No device called ${id}`)
    return state
  }

  #log(device: string, iface: string | undefined, action: TraceEvent['action'], detail: string): void {
    this.trace.push({ step: ++this.#step, device, ...(iface && { iface }), action, detail })
  }

  #run(): void {
    let handled = 0
    while (this.#queue.length) {
      const { tick, device, iface, frame } = this.#queue.shift()!
      this.#tick = tick
      if (++handled > STORM_LIMIT) {
        this.#log(device, iface, 'storm', 'broadcast storm: frames are looping between switches')
        this.#queue = []
        break
      }
      const target = this.device(device)
      if (target.kind === 'switch') this.#switchFrame(target, iface, frame)
      else this.#receive(target, getInterface(target, iface), frame)
    }
    // Nothing is in flight, so an ARP reply that has not come is not coming.
    for (const [id, state] of this.#runtime) {
      for (const { nextHop, iface } of state.waiting) this.#log(id, iface, 'drop', `no ARP reply from ${nextHop}`)
      state.waiting = []
    }
  }

  #transmit(device: DeviceConfig, iface: string, frame: Frame): void {
    const peer = peerOf(this.config, device.id, iface)
    if (!peer || !this.isUp(device.id, iface)) {
      this.#log(device.id, iface, 'drop', 'interface is down')
      return
    }
    const tick = this.#tick + 1
    this.#crossings.push({ tick, from: { device: device.id, iface }, to: { ...peer }, kind: kindOf(frame) })
    this.#queue.push({ tick, device: peer.device, iface: peer.iface, frame })
  }

  // --- Switching ---------------------------------------------------------------------------

  #hasVlan(device: DeviceConfig, vlan: number): boolean {
    return device.vlans!.some((v) => v.id === vlan)
  }

  #canCarry(device: DeviceConfig, ifaceName: string, vlan: number): boolean {
    const iface = getInterface(device, ifaceName)
    if (!this.#hasVlan(device, vlan) || !this.isUp(device.id, ifaceName)) return false
    if (iface.mode === 'access') return iface.accessVlan === vlan
    return iface.allowedVlans === 'all' || iface.allowedVlans!.includes(vlan)
  }

  #switchFrame(device: DeviceConfig, inName: string, frame: Frame): void {
    const inbound = getInterface(device, inName)
    if (inbound.mode === 'access' && frame.vlan !== undefined) {
      this.#log(device.id, inName, 'drop', `tagged for VLAN ${frame.vlan} on an access port`)
      return
    }
    const vlan = inbound.mode === 'access' ? inbound.accessVlan! : (frame.vlan ?? inbound.nativeVlan!)
    if (!this.#canCarry(device, inName, vlan)) {
      this.#log(device.id, inName, 'drop', `VLAN ${vlan} is not carried on this port`)
      return
    }

    // Learn first: the source MAC is reachable through the port the frame came in on.
    const macs = this.#state(device.id).macs
    const learned = macs.get(`${vlan} ${frame.src}`)
    if (learned?.iface !== inName) {
      macs.set(`${vlan} ${frame.src}`, { vlan, mac: frame.src, iface: inName })
      this.#log(device.id, inName, 'learn', `${frame.src} is on this port in VLAN ${vlan}`)
    }

    const known = frame.dst === BROADCAST ? undefined : macs.get(`${vlan} ${frame.dst}`)
    if (known && this.#canCarry(device, known.iface, vlan)) {
      if (known.iface === inName) {
        this.#log(device.id, inName, 'drop', 'destination is on the port it came from')
        return
      }
      this.#log(device.id, known.iface, 'forward', `${frame.dst} in VLAN ${vlan}`)
      this.#egress(device, known.iface, vlan, frame)
      return
    }

    // Broadcast or unknown destination: every other port in the VLAN gets a copy.
    const ports = device.interfaces.filter((i) => i.name !== inName && this.#canCarry(device, i.name, vlan))
    const why = frame.dst === BROADCAST ? 'broadcast' : 'unknown destination'
    this.#log(device.id, inName, 'flood', `${why} in VLAN ${vlan} to ${ports.length} port(s)`)
    for (const port of ports) this.#egress(device, port.name, vlan, frame)
  }

  #egress(device: DeviceConfig, ifaceName: string, vlan: number, frame: Frame): void {
    const { vlan: _tag, ...untagged } = frame
    const iface = getInterface(device, ifaceName)
    const tagged = iface.mode === 'trunk' && iface.nativeVlan !== vlan
    this.#transmit(device, ifaceName, tagged ? { ...untagged, vlan } : untagged)
  }

  // --- Hosts and routers -------------------------------------------------------------------

  #owns(device: DeviceConfig, ip: string): boolean {
    return device.interfaces.some((i) => i.ip === ip && this.isUp(device.id, i.name))
  }

  #lookup(device: DeviceConfig, dst: string): Route | undefined {
    return this.routes(device.id).find((route) => inSubnet(dst, route.network, route.mask))
  }

  #receive(device: DeviceConfig, iface: InterfaceConfig, frame: Frame): void {
    // Hosts and routers ignore frames for someone else, and tags they have no subinterface for.
    if (frame.vlan !== undefined || (frame.dst !== BROADCAST && frame.dst !== iface.mac)) return
    if (frame.payload.type === 'arp') this.#receiveArp(device, iface, frame.payload)
    else this.#receiveIp(device, iface, frame.payload)
  }

  #receiveArp(device: DeviceConfig, iface: InterfaceConfig, arp: ArpPayload): void {
    if (!iface.ip || arp.targetIp !== iface.ip) return
    const state = this.#state(device.id)
    state.arp.set(arp.senderIp, { mac: arp.senderMac, iface: iface.name })
    if (arp.op === 'request') {
      this.#log(device.id, iface.name, 'send', `ARP reply: ${iface.ip} is at ${iface.mac}`)
      this.#transmit(device, iface.name, {
        src: iface.mac,
        dst: arp.senderMac,
        payload: { type: 'arp', op: 'reply', senderIp: iface.ip, senderMac: iface.mac, targetIp: arp.senderIp },
      })
      return
    }
    const ready = state.waiting.filter((w) => w.nextHop === arp.senderIp)
    state.waiting = state.waiting.filter((w) => w.nextHop !== arp.senderIp)
    for (const { packet } of ready) this.#sendIp(device, packet)
  }

  #receiveIp(device: DeviceConfig, iface: InterfaceConfig, packet: IpPayload): void {
    if (this.#owns(device, packet.dst)) {
      this.#log(device.id, iface.name, 'receive', `${packet.icmp} from ${packet.src}`)
      if (packet.icmp === 'echo') {
        this.#sendIp(device, { ...packet, src: packet.dst, dst: packet.src, ttl: DEFAULT_TTL, icmp: 'reply' })
      } else if (!this.#results.has(packet.probe)) {
        this.#results.set(packet.probe, { status: packet.icmp, from: packet.src })
      }
      return
    }
    if (device.kind !== 'router') {
      this.#log(device.id, iface.name, 'drop', `packet for ${packet.dst} is not for this host`)
      return
    }
    if (packet.ttl <= 1) {
      this.#log(device.id, iface.name, 'drop', `TTL ran out on the way to ${packet.dst}`)
      this.#sendError(device, iface, packet, 'ttl-exceeded')
      return
    }
    if (!this.#lookup(device, packet.dst)) {
      this.#log(device.id, iface.name, 'drop', `no route to ${packet.dst}`)
      this.#sendError(device, iface, packet, 'unreachable')
      return
    }
    this.#sendIp(device, { ...packet, ttl: packet.ttl - 1 })
  }

  #sendError(device: DeviceConfig, iface: InterfaceConfig, about: IpPayload, icmp: 'ttl-exceeded' | 'unreachable'): void {
    // Never answer an error with an error, or two routers could argue forever.
    if (about.icmp !== 'echo' || !iface.ip) return
    this.#sendIp(device, { type: 'ip', src: iface.ip, dst: about.src, ttl: DEFAULT_TTL, icmp, probe: about.probe })
  }

  #sendIp(device: DeviceConfig, packet: IpPayload): void {
    const route = this.#lookup(device, packet.dst)
    if (!route) {
      this.#log(device.id, undefined, 'drop', `no route to ${packet.dst}`)
      return
    }
    const iface = getInterface(device, route.iface)
    const nextHop = route.nextHop ?? packet.dst
    const state = this.#state(device.id)
    const neighbor = state.arp.get(nextHop)
    if (neighbor && neighbor.iface === iface.name) {
      const how = route.nextHop ? `via ${route.nextHop}` : 'directly'
      this.#log(device.id, iface.name, 'route', `${packet.icmp} to ${packet.dst} ${how}`)
      this.#transmit(device, iface.name, { src: iface.mac, dst: neighbor.mac, payload: packet })
      return
    }

    // Like Cisco routers, drop the packet that triggers ARP. That is why the first ping is a dot.
    if (device.kind === 'router') this.#log(device.id, iface.name, 'drop', `waiting on ARP for ${nextHop}`)
    else state.waiting.push({ nextHop, iface: iface.name, packet })
    this.#log(device.id, iface.name, 'send', `ARP request: who has ${nextHop}?`)
    this.#transmit(device, iface.name, {
      src: iface.mac,
      dst: BROADCAST,
      payload: { type: 'arp', op: 'request', senderIp: iface.ip!, senderMac: iface.mac, targetIp: nextHop },
    })
  }
}
