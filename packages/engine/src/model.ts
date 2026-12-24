import { inSubnet, isHostAddress, networkOf, parseIp, prefixLength } from './ip.ts'

export type DeviceKind = 'host' | 'switch' | 'router'

export interface InterfaceConfig {
  name: string
  mac: string
  shutdown: boolean
  description?: string
  ip?: string
  mask?: string
  /** Switch ports only. */
  mode?: 'access' | 'trunk'
  accessVlan?: number
  nativeVlan?: number
  allowedVlans?: number[] | 'all'
}

export interface StaticRoute {
  network: string
  mask: string
  nextHop: string
}

export interface DeviceConfig {
  /** Stable name used by cables, goals and labs. */
  id: string
  /** What the prompt shows. The player can change it. */
  hostname: string
  kind: DeviceKind
  /** What the device is for, in plain words: "Accounting PC". */
  label?: string
  interfaces: InterfaceConfig[]
  gateway?: string
  routes?: StaticRoute[]
  vlans?: { id: number; name: string }[]
}

export interface Endpoint {
  device: string
  iface: string
}

export interface Link {
  a: Endpoint
  b: Endpoint
}

export interface NetworkConfig {
  devices: DeviceConfig[]
  links: Link[]
}

/** The shape people and agents write. `buildNetwork` fills in the rest. */
export interface DeviceSpec {
  id: string
  kind: DeviceKind
  label?: string
  interfaces: (Omit<InterfaceConfig, 'mac' | 'shutdown'> & { shutdown?: boolean })[]
  gateway?: string
  routes?: StaticRoute[]
  vlans?: { id: number; name?: string }[]
}

export interface NetworkSpec {
  devices: DeviceSpec[]
  links: Link[]
}

export class SpecError extends Error {
  problems: string[]
  constructor(problems: string[]) {
    super(`The network has ${problems.length} problem(s):\n- ${problems.join('\n- ')}`)
    this.name = 'SpecError'
    this.problems = problems
  }
}

const hex = (n: number): string => n.toString(16).padStart(2, '0')

const INTERFACE_TYPES = ['FastEthernet', 'GigabitEthernet', 'Ethernet']

/** "g0/1", "Gi0/1" and "gigabitethernet 0/1" all become "GigabitEthernet0/1". */
export function canonicalInterface(text: string): string | undefined {
  const match = /^([a-z]+)\s*(\d+(?:\/\d+)*)$/i.exec(text.trim())
  if (!match) return undefined
  const type = INTERFACE_TYPES.find((t) => t.toLowerCase().startsWith(match[1]!.toLowerCase()))
  return type && `${type}${match[2]}`
}

export function shortInterface(name: string): string {
  return name.replace(/^([A-Za-z]{2})[A-Za-z]*/, '$1')
}

/** Fill in defaults, then reject anything the engine could not simulate honestly. */
export function buildNetwork(spec: NetworkSpec): NetworkConfig {
  const devices = spec.devices.map((device, d): DeviceConfig => {
    const interfaces = device.interfaces.map((iface, i): InterfaceConfig => {
      const base: InterfaceConfig = {
        ...iface,
        name: canonicalInterface(iface.name) ?? iface.name,
        mac: `0200.00${hex((d + 1) >> 8)}.${hex((d + 1) & 255)}${hex(i + 1)}`,
        shutdown: iface.shutdown ?? false,
      }
      if (device.kind !== 'switch') return base
      return {
        ...base,
        mode: iface.mode ?? 'access',
        accessVlan: iface.accessVlan ?? 1,
        nativeVlan: iface.nativeVlan ?? 1,
        allowedVlans: iface.allowedVlans ?? 'all',
      }
    })
    const built: DeviceConfig = { id: device.id, hostname: device.id, kind: device.kind, interfaces }
    if (device.label) built.label = device.label
    if (device.kind === 'host' && device.gateway) built.gateway = device.gateway
    if (device.kind === 'router') built.routes = structuredClone(device.routes ?? [])
    if (device.kind === 'switch') {
      const vlans = new Map([[1, 'default']])
      for (const vlan of device.vlans ?? []) vlans.set(vlan.id, vlan.name ?? defaultVlanName(vlan.id))
      built.vlans = [...vlans].map(([id, name]) => ({ id, name })).sort((x, y) => x.id - y.id)
    }
    return built
  })
  const links = spec.links.map(({ a, b }) => ({
    a: { device: a.device, iface: canonicalInterface(a.iface) ?? a.iface },
    b: { device: b.device, iface: canonicalInterface(b.iface) ?? b.iface },
  }))
  const config = { devices, links }
  const problems = findProblems(config, spec)
  if (problems.length) throw new SpecError(problems)
  return config
}

export const defaultVlanName = (id: number): string => `VLAN${String(id).padStart(4, '0')}`

function findProblems(config: NetworkConfig, spec: NetworkSpec): string[] {
  const problems: string[] = []
  const ids = new Set<string>()
  const addresses = new Map<string, string>()

  config.devices.forEach((device, d) => {
    const at = device.id
    if (!/^[A-Za-z][A-Za-z0-9-]{0,62}$/.test(device.id)) {
      problems.push(`"${device.id}": device names start with a letter and use only letters, digits and dashes`)
    }
    if (ids.has(device.id.toLowerCase())) problems.push(`${at}: device name is used twice`)
    ids.add(device.id.toLowerCase())
    if (device.interfaces.length === 0) problems.push(`${at}: has no interfaces`)
    if (device.interfaces.length > 255) problems.push(`${at}: has more than 255 interfaces`)
    if (device.kind === 'host' && device.interfaces.length > 1) problems.push(`${at}: a host has one interface`)

    const given = spec.devices[d]!
    if (device.kind !== 'host' && given.gateway) problems.push(`${at}: only hosts have a gateway`)
    if (device.kind !== 'router' && given.routes?.length) problems.push(`${at}: only routers have static routes`)
    if (device.kind !== 'switch' && given.vlans?.length) problems.push(`${at}: only switches have VLANs`)

    const names = new Set<string>()
    const subnets: { iface: string; ip: string; mask: string }[] = []
    for (const iface of device.interfaces) {
      const where = `${at} ${iface.name}`
      if (!canonicalInterface(iface.name)) {
        problems.push(`${where}: use a name like FastEthernet0/1 or GigabitEthernet0/0`)
      }
      if (names.has(iface.name)) problems.push(`${where}: interface is listed twice`)
      names.add(iface.name)

      if (device.kind === 'switch') {
        if (iface.ip || iface.mask) problems.push(`${where}: switch ports don't take an IP address yet`)
        const vlans = [iface.accessVlan!, iface.nativeVlan!, ...(iface.allowedVlans === 'all' ? [] : iface.allowedVlans!)]
        for (const id of vlans) if (!isVlanId(id)) problems.push(`${where}: VLAN ${id} is not between 1 and 4094`)
        if (iface.mode === 'access' && !device.vlans!.some((v) => v.id === iface.accessVlan)) {
          problems.push(`${where}: VLAN ${iface.accessVlan} does not exist on ${at}`)
        }
        continue
      }
      if (iface.mode || iface.accessVlan || iface.nativeVlan || iface.allowedVlans) {
        problems.push(`${where}: only switch ports have VLAN settings`)
      }
      if (!iface.ip && !iface.mask) continue
      if (!iface.ip || !iface.mask) {
        problems.push(`${where}: needs both an IP address and a mask`)
        continue
      }
      if (!isHostAddress(iface.ip, iface.mask)) {
        problems.push(`${where}: ${iface.ip} ${iface.mask} is not a usable host address and mask`)
        continue
      }
      const other = addresses.get(iface.ip)
      if (other) problems.push(`${where}: ${iface.ip} is already used by ${other}`)
      addresses.set(iface.ip, where)
      const clash = subnets.find((s) => overlaps(s, { ip: iface.ip!, mask: iface.mask! }))
      if (clash) problems.push(`${where}: its subnet overlaps with ${clash.iface}`)
      subnets.push({ iface: iface.name, ip: iface.ip, mask: iface.mask })
    }

    if (device.gateway && parseIp(device.gateway) === undefined) {
      problems.push(`${at}: gateway ${device.gateway} is not an IP address`)
    }
    for (const route of device.routes ?? []) {
      const text = `${route.network} ${route.mask} ${route.nextHop}`
      if (!isRoute(route)) problems.push(`${at}: route "${text}" is not valid`)
    }
    for (const vlan of device.vlans ?? []) {
      if (!isVlanId(vlan.id)) problems.push(`${at}: VLAN ${vlan.id} is not between 1 and 4094`)
    }
  })

  const used = new Set<string>()
  for (const link of config.links) {
    for (const end of [link.a, link.b]) {
      const device = config.devices.find((d) => d.id === end.device)
      const key = `${end.device} ${end.iface}`
      if (!device) problems.push(`Cable to ${key}: there is no device called ${end.device}`)
      else if (!device.interfaces.some((i) => i.name === end.iface)) {
        problems.push(`Cable to ${key}: ${end.device} has no such interface`)
      }
      if (used.has(key)) problems.push(`${key}: has more than one cable`)
      used.add(key)
    }
  }
  return problems
}

export const isVlanId = (id: number): boolean => Number.isInteger(id) && id >= 1 && id <= 4094

export function isRoute(route: StaticRoute): boolean {
  if (parseIp(route.network) === undefined || parseIp(route.nextHop) === undefined) return false
  if (prefixLength(route.mask) === undefined) return false
  return networkOf(route.network, route.mask) === route.network
}

export function overlaps(x: { ip: string; mask: string }, y: { ip: string; mask: string }): boolean {
  return inSubnet(x.ip, y.ip, y.mask) || inSubnet(y.ip, x.ip, x.mask)
}

export function getDevice(config: NetworkConfig, id: string): DeviceConfig {
  const device = config.devices.find((d) => d.id === id)
  if (!device) throw new Error(`No device called ${id}`)
  return device
}

export function getInterface(device: DeviceConfig, name: string): InterfaceConfig {
  const iface = device.interfaces.find((i) => i.name === name)
  if (!iface) throw new Error(`${device.id} has no interface ${name}`)
  return iface
}

/** The other end of the cable plugged into this interface. */
export function peerOf(config: NetworkConfig, device: string, iface: string): Endpoint | undefined {
  for (const { a, b } of config.links) {
    if (a.device === device && a.iface === iface) return b
    if (b.device === device && b.iface === iface) return a
  }
  return undefined
}
