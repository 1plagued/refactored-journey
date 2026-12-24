import { inSubnet, isHostAddress, networkOf, prefixLength } from '../ip.ts'
import { defaultVlanName, getInterface, isRoute, overlaps, peerOf } from '../model.ts'
import type { DeviceConfig, DeviceKind, InterfaceConfig } from '../model.ts'
import type { Network } from '../network.ts'
import { parseVlanList } from './parse.ts'
import type { Command } from './parse.ts'
import * as show from './show.ts'

export type Mode = 'user' | 'privileged' | 'config' | 'interface' | 'vlan'

export interface Context {
  net: Network
  device: DeviceConfig
  mode: Mode
  /** The interface being configured, in interface mode. */
  iface?: string
  vlan?: number
  /** Set when the player leaves the console. */
  closed: boolean
}

type Cmd = Command<Context>
const cmd = (pattern: string, help: string, run: Cmd['run']): Cmd => ({ pattern, help, run })

/** Help text for words that lead to more words. */
export const WORDS: Record<string, string> = {
  access: 'Access port settings',
  address: 'Set the IP address',
  allowed: 'VLANs allowed on the trunk',
  arp: 'ARP table',
  clear: 'Reset learned tables',
  configure: 'Enter configuration mode',
  copy: 'Copy a configuration',
  interface: 'Choose an interface',
  interfaces: 'Interface status',
  ip: 'IP settings and information',
  mac: 'MAC address information',
  mode: 'Access or trunk',
  native: 'VLAN sent without a tag',
  no: 'Undo a setting',
  show: 'Show information',
  switchport: 'Switch port settings',
  trunk: 'Trunk port settings',
  vlan: 'VLAN settings',
}

const currentInterface = (c: Context): InterfaceConfig => getInterface(c.device, c.iface!)

const enterInterface = (c: Context, [name]: string[]): string | void => {
  if (!c.device.interfaces.some((i) => i.name === name)) return `% ${c.device.hostname} has no interface ${name}`
  c.mode = 'interface'
  c.iface = name!
}

const ensureVlan = (c: Context, id: number): boolean => {
  if (c.device.vlans!.some((v) => v.id === id)) return false
  c.device.vlans!.push({ id, name: defaultVlanName(id) })
  c.device.vlans!.sort((x, y) => x.id - y.id)
  return true
}

const saved = () => 'Building configuration...\n[OK]'

// --- Exec ------------------------------------------------------------------------------------

const look = (kind: DeviceKind): Cmd[] => [
  cmd('show ip interface brief', 'Address and status of every interface', (c) => show.ipInterfaceBrief(c.net, c.device)),
  cmd('show interfaces', 'Details of every interface', (c) =>
    c.device.interfaces.map((i) => show.interfaceDetail(c.net, c.device, i)).join('\n'),
  ),
  cmd('show interfaces <iface>', 'Details of one interface', (c, [name]) => {
    const iface = c.device.interfaces.find((i) => i.name === name)
    return iface ? show.interfaceDetail(c.net, c.device, iface) : `% ${c.device.hostname} has no interface ${name}`
  }),
  ...(kind === 'switch'
    ? [
        cmd('show interfaces status', 'Status and VLAN of every port', (c) => show.interfacesStatus(c.net, c.device)),
        cmd('show interfaces trunk', 'Trunks and the VLANs they carry', (c) => show.interfacesTrunk(c.net, c.device)),
        cmd('show vlan', 'VLANs and their access ports', (c) => show.vlanBrief(c.net, c.device)),
        cmd('show vlan brief', 'VLANs and their access ports', (c) => show.vlanBrief(c.net, c.device)),
        cmd('show mac address-table', 'MAC addresses learned on each port', (c) => show.macTable(c.net, c.device)),
      ]
    : [
        cmd('show ip route', 'Routing table', (c) => show.ipRoute(c.net, c.device)),
        cmd('show arp', 'ARP table', (c) => show.arp(c.net, c.device)),
        cmd('show ip arp', 'ARP table', (c) => show.arp(c.net, c.device)),
        cmd('ping <ip>', 'Send echo messages', (c, [ip]) => show.routerPing(c.net, c.device, ip!)),
        cmd('traceroute <ip>', 'Trace the route to an address', (c, [ip]) => show.traceroute(c.net, c.device, ip!)),
      ]),
]

const leave = cmd('exit', 'Leave the console', (c) => void (c.closed = true))

const user = (kind: DeviceKind): Cmd[] => [
  cmd('enable', 'Turn on privileged commands', (c) => void (c.mode = 'privileged')),
  leave,
  ...look(kind),
]

const privileged = (kind: DeviceKind): Cmd[] => [
  cmd('configure terminal', 'Configure from the terminal', (c) => {
    c.mode = 'config'
    return 'Enter configuration commands, one per line. Type end to finish.'
  }),
  cmd('disable', 'Turn off privileged commands', (c) => void (c.mode = 'user')),
  leave,
  cmd('show running-config', 'Current configuration', (c) => show.runningConfig(c.device)),
  cmd('write memory', 'Save the configuration', saved),
  cmd('write', 'Save the configuration', saved),
  cmd('copy running-config startup-config', 'Save the configuration', saved),
  kind === 'switch'
    ? cmd('clear mac address-table', 'Forget learned MAC addresses', (c) => c.net.clearTables(c.device.id))
    : cmd('clear arp', 'Forget learned ARP entries', (c) => c.net.clearTables(c.device.id)),
  ...look(kind),
]

// --- Configuration ---------------------------------------------------------------------------

const back = (to: Mode) => (c: Context) => void (c.mode = to)
const end = cmd('end', 'Go back to privileged mode', back('privileged'))

const config = (kind: DeviceKind): Cmd[] => [
  cmd('hostname <word>', 'Rename this device', (c, [name]) => void (c.device.hostname = name!)),
  cmd('interface <iface>', 'Configure an interface', enterInterface),
  cmd('exit', 'Go back to privileged mode', back('privileged')),
  end,
  ...(kind === 'switch'
    ? [
        cmd('vlan <vlan>', 'Create or edit a VLAN', (c, [id]) => {
          ensureVlan(c, Number(id))
          c.mode = 'vlan'
          c.vlan = Number(id)
        }),
        cmd('no vlan <vlan>', 'Delete a VLAN', (c, [id]) => {
          if (Number(id) === 1) return '%Default VLAN 1 may not be deleted.'
          c.device.vlans = c.device.vlans!.filter((v) => v.id !== Number(id))
        }),
      ]
    : [
        cmd('ip route <ip> <mask> <ip>', 'Add a static route', (c, [network, mask, nextHop]) => {
          const route = { network: network!, mask: mask!, nextHop: nextHop! }
          if (!isRoute(route)) return '%Inconsistent address and mask'
          if (c.device.interfaces.some((i) => i.ip === nextHop)) return "%Invalid next hop address (it's this router)"
          const same = (r: typeof route) => r.network === route.network && r.mask === route.mask && r.nextHop === route.nextHop
          if (!c.device.routes!.some(same)) c.device.routes!.push(route)
        }),
        cmd('no ip route <ip> <mask>', 'Remove static routes to a network', (c, [network, mask]) =>
          removeRoutes(c, (r) => r.network === network && r.mask === mask),
        ),
        cmd('no ip route <ip> <mask> <ip>', 'Remove one static route', (c, [network, mask, nextHop]) =>
          removeRoutes(c, (r) => r.network === network && r.mask === mask && r.nextHop === nextHop),
        ),
      ]),
]

function removeRoutes(c: Context, matches: (r: { network: string; mask: string; nextHop: string }) => boolean): string | void {
  const kept = c.device.routes!.filter((r) => !matches(r))
  if (kept.length === c.device.routes!.length) return '%No matching route to delete'
  c.device.routes = kept
}

const iface = (kind: DeviceKind): Cmd[] => [
  cmd('description <line>', 'Label this interface', (c, [text]) => void (currentInterface(c).description = text!)),
  cmd('no description', 'Remove the label', (c) => void delete currentInterface(c).description),
  cmd('shutdown', 'Turn this interface off', (c) => {
    const target = currentInterface(c)
    if (target.shutdown) return
    target.shutdown = true
    return `%LINK-5-CHANGED: Interface ${target.name}, changed state to administratively down`
  }),
  cmd('no shutdown', 'Turn this interface on', (c) => {
    const target = currentInterface(c)
    if (!target.shutdown) return
    target.shutdown = false
    if (c.net.isUp(c.device.id, target.name)) return `%LINK-3-UPDOWN: Interface ${target.name}, changed state to up`
    const why = peerOf(c.net.config, c.device.id, target.name) ? 'the other end is off' : 'no cable'
    return `%LINK-3-UPDOWN: Interface ${target.name}, changed state to down (${why})`
  }),
  cmd('exit', 'Go back to configuration mode', back('config')),
  end,
  ...(kind === 'switch' ? switchport : routed),
]

const routed: Cmd[] = [
  cmd('ip address <ip> <mask>', 'Set the IP address', (c, [ip, mask]) => {
    if (!isHostAddress(ip!, mask!)) return `Bad mask /${prefixLength(mask!)} for address ${ip}`
    const target = currentInterface(c)
    const clash = c.device.interfaces.find(
      (i) => i !== target && i.ip && overlaps({ ip: i.ip, mask: i.mask! }, { ip: ip!, mask: mask! }),
    )
    if (clash) return `% ${networkOf(ip!, mask!)} overlaps with ${clash.name}`
    target.ip = ip!
    target.mask = mask!
    c.net.clearTables(c.device.id)
  }),
  cmd('no ip address', 'Remove the IP address', (c) => {
    const target = currentInterface(c)
    delete target.ip
    delete target.mask
    c.net.clearTables(c.device.id)
  }),
]

const allowed = (change: (now: number[], listed: number[]) => number[]) => (c: Context, [list]: string[]) => {
  const target = currentInterface(c)
  const now = target.allowedVlans === 'all' ? parseVlanList('1-4094')! : target.allowedVlans!
  const next = change(now, parseVlanList(list!)!)
  target.allowedVlans = next.length === 4094 ? 'all' : next
}

const switchport: Cmd[] = [
  cmd('switchport mode access', 'One VLAN, no tags', (c) => void (currentInterface(c).mode = 'access')),
  cmd('switchport mode trunk', 'Many VLANs, tagged', (c) => void (currentInterface(c).mode = 'trunk')),
  cmd('switchport access vlan <vlan>', 'VLAN for this access port', (c, [id]) => {
    const created = ensureVlan(c, Number(id))
    currentInterface(c).accessVlan = Number(id)
    if (created) return `% Access VLAN does not exist. Creating vlan ${id}`
  }),
  cmd('no switchport access vlan', 'Put this port back in VLAN 1', (c) => void (currentInterface(c).accessVlan = 1)),
  cmd('switchport trunk native vlan <vlan>', 'VLAN sent without a tag', (c, [id]) => {
    currentInterface(c).nativeVlan = Number(id)
  }),
  cmd('switchport trunk allowed vlan all', 'Allow every VLAN', (c) => void (currentInterface(c).allowedVlans = 'all')),
  cmd('switchport trunk allowed vlan <vlans>', 'Allow only these VLANs', allowed((_now, listed) => listed)),
  cmd(
    'switchport trunk allowed vlan add <vlans>',
    'Allow these VLANs too',
    allowed((now, listed) => [...new Set([...now, ...listed])].sort((x, y) => x - y)),
  ),
  cmd(
    'switchport trunk allowed vlan remove <vlans>',
    'Stop allowing these VLANs',
    allowed((now, listed) => now.filter((id) => !listed.includes(id))),
  ),
]

const vlan: Cmd[] = [
  cmd('name <word>', 'Name this VLAN', (c, [name]) => {
    c.device.vlans!.find((v) => v.id === c.vlan)!.name = name!
  }),
  cmd('exit', 'Go back to configuration mode', back('config')),
  end,
]

// --- Hosts -----------------------------------------------------------------------------------

export const HOST: Cmd[] = [
  cmd('ipconfig', 'Show the IP settings', (c) => show.hostConfig(c.device)),
  cmd('ipconfig /all', 'Show the IP settings and MAC address', (c) => show.hostConfig(c.device, true)),
  cmd('ipconfig <ip> <mask>', 'Set the address and mask, no gateway', (c, args) => setHost(c, args)),
  cmd('ipconfig <ip> <mask> <ip>', 'Set the address, mask and gateway', (c, args) => setHost(c, args)),
  cmd('ping <ip>', 'Send echo messages', (c, [ip]) => show.hostPing(c.net, c.device, ip!)),
  cmd('tracert <ip>', 'Trace the route to an address', (c, [ip]) => show.traceroute(c.net, c.device, ip!)),
  cmd('traceroute <ip>', 'Trace the route to an address', (c, [ip]) => show.traceroute(c.net, c.device, ip!)),
  cmd('arp -a', 'Show the ARP table', (c) => show.hostArp(c.net, c.device)),
  leave,
]

function setHost(c: Context, [ip, mask, gateway]: string[]): string | void {
  if (!isHostAddress(ip!, mask!)) return `${ip} ${mask} is not a usable address and mask.`
  const target = c.device.interfaces[0]!
  target.ip = ip!
  target.mask = mask!
  if (gateway) c.device.gateway = gateway
  else delete c.device.gateway
  c.net.clearTables(c.device.id)
  if (gateway && !inSubnet(gateway, ip!, mask!)) return `Warning: gateway ${gateway} is not in the same subnet as ${ip}.`
}

const tables = (kind: DeviceKind): Record<Mode, Cmd[]> => ({
  user: user(kind),
  privileged: privileged(kind),
  config: config(kind),
  interface: iface(kind),
  vlan: kind === 'switch' ? vlan : [],
})

export const GEAR = { switch: tables('switch'), router: tables('router') }
