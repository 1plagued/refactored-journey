import { prefixLength } from '../ip.ts'
import { shortInterface } from '../model.ts'
import type { DeviceConfig, InterfaceConfig } from '../model.ts'
import type { Network, ProbeResult } from '../network.ts'
import { formatVlanList } from './parse.ts'

const table = (rows: string[][], widths: number[]): string =>
  rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('').trimEnd()).join('\n')

const status = (net: Network, device: DeviceConfig, iface: InterfaceConfig): string =>
  iface.shutdown ? 'administratively down' : net.isUp(device.id, iface.name) ? 'up' : 'down'

export function ipInterfaceBrief(net: Network, device: DeviceConfig): string {
  const rows = device.interfaces.map((i) => {
    const state = status(net, device, i)
    return [i.name, i.ip ?? 'unassigned', 'YES', i.ip ? 'manual' : 'unset', state, state === 'up' ? 'up' : 'down']
  })
  return table([['Interface', 'IP-Address', 'OK?', 'Method', 'Status', 'Protocol'], ...rows], [23, 16, 4, 7, 22, 8])
}

export function interfaceDetail(net: Network, device: DeviceConfig, iface: InterfaceConfig): string {
  const state = status(net, device, iface)
  const lines = [`${iface.name} is ${state}, line protocol is ${state === 'up' ? 'up' : 'down'}`]
  lines.push(`  Hardware address is ${iface.mac}`)
  if (iface.description) lines.push(`  Description: ${iface.description}`)
  if (iface.ip) lines.push(`  Internet address is ${iface.ip}/${prefixLength(iface.mask!)}`)
  return lines.join('\n')
}

export function interfacesStatus(net: Network, device: DeviceConfig): string {
  const rows = device.interfaces.map((i) => {
    const state = i.shutdown ? 'disabled' : net.isUp(device.id, i.name) ? 'connected' : 'notconnect'
    return [shortInterface(i.name), (i.description ?? '').slice(0, 18), state, i.mode === 'trunk' ? 'trunk' : `${i.accessVlan}`]
  })
  return table([['Port', 'Name', 'Status', 'Vlan'], ...rows], [10, 19, 13, 6])
}

export function interfacesTrunk(net: Network, device: DeviceConfig): string {
  const trunks = device.interfaces.filter((i) => i.mode === 'trunk' && net.isUp(device.id, i.name))
  if (!trunks.length) return ''
  const name = (i: InterfaceConfig) => shortInterface(i.name)
  const active = (i: InterfaceConfig) =>
    device.vlans!.map((v) => v.id).filter((id) => i.allowedVlans === 'all' || i.allowedVlans!.includes(id))
  return [
    table(
      [
        ['Port', 'Mode', 'Encapsulation', 'Status', 'Native vlan'],
        ...trunks.map((i) => [name(i), 'on', '802.1q', 'trunking', `${i.nativeVlan}`]),
      ],
      [12, 13, 15, 14, 11],
    ),
    table([['Port', 'Vlans allowed on trunk'], ...trunks.map((i) => [name(i), formatVlanList(i.allowedVlans!)])], [12]),
    table(
      [['Port', 'Vlans allowed and active'], ...trunks.map((i) => [name(i), formatVlanList(active(i))])],
      [12],
    ),
  ].join('\n\n')
}

export function vlanBrief(net: Network, device: DeviceConfig): string {
  const rows = device.vlans!.flatMap((vlan) => {
    // Working trunks are left out, the way a real switch does it.
    const ports = device.interfaces
      .filter((i) => i.accessVlan === vlan.id && !(i.mode === 'trunk' && net.isUp(device.id, i.name)))
      .map((i) => shortInterface(i.name))
    const lines: string[] = []
    for (let i = 0; i < ports.length; i += 4) lines.push(ports.slice(i, i + 4).join(', '))
    const first = [`${vlan.id}`, vlan.name, 'active', lines[0] ?? '']
    return [first, ...lines.slice(1).map((line) => ['', '', '', line])]
  })
  const rule = ['----', '-'.repeat(32), '---------', '-'.repeat(31)]
  return table([['VLAN', 'Name', 'Status', 'Ports'], rule, ...rows], [5, 33, 10, 31])
}

export function macTable(net: Network, device: DeviceConfig): string {
  const entries = net.macTable(device.id).sort((x, y) => x.vlan - y.vlan || x.mac.localeCompare(y.mac))
  const rows = entries.map((e) => [`${e.vlan}`.padStart(4), e.mac, 'DYNAMIC', shortInterface(e.iface)])
  const rule = ['----', '-----------', '--------', '-----']
  return `${table([['Vlan', 'Mac Address', 'Type', 'Ports'], rule, ...rows], [8, 18, 12, 6])}\nTotal Mac Addresses for this criterion: ${rows.length}`
}

export function arp(net: Network, device: DeviceConfig): string {
  const own = device.interfaces
    .filter((i) => i.ip && net.isUp(device.id, i.name))
    .map((i) => ['Internet', i.ip!, i.mac, 'ARPA', i.name])
  const learned = net.arpTable(device.id).map((e) => ['Internet', e.ip, e.mac, 'ARPA', e.iface])
  return table([['Protocol', 'Address', 'Hardware Addr', 'Type', 'Interface'], ...own, ...learned], [10, 17, 16, 7, 20])
}

export function ipRoute(net: Network, device: DeviceConfig): string {
  const routes = net.routes(device.id)
  const lines = ['Codes: L - local, C - connected, S - static, * - candidate default', '']
  const fallback = routes.find((r) => r.mask === '0.0.0.0')
  lines.push(
    fallback
      ? `Gateway of last resort is ${fallback.nextHop} to network 0.0.0.0`
      : 'Gateway of last resort is not set',
    '',
  )
  for (const route of routes) {
    const prefix = `${route.network}/${prefixLength(route.mask)}`
    if (route.source === 'connected') {
      const ip = device.interfaces.find((i) => i.name === route.iface)!.ip
      lines.push(`C     ${prefix} is directly connected, ${route.iface}`)
      lines.push(`L     ${ip}/32 is directly connected, ${route.iface}`)
    } else {
      lines.push(`${route === fallback ? 'S*' : 'S '}    ${prefix} [1/0] via ${route.nextHop}`)
    }
  }
  return lines.join('\n')
}

export function runningConfig(device: DeviceConfig): string {
  const lines = [`hostname ${device.hostname}`, '!']
  for (const vlan of device.vlans ?? []) if (vlan.id !== 1) lines.push(`vlan ${vlan.id}`, ` name ${vlan.name}`, '!')
  for (const iface of device.interfaces) {
    lines.push(`interface ${iface.name}`)
    if (iface.description) lines.push(` description ${iface.description}`)
    if (device.kind === 'router') lines.push(iface.ip ? ` ip address ${iface.ip} ${iface.mask}` : ' no ip address')
    if (device.kind === 'switch') {
      if (iface.accessVlan !== 1) lines.push(` switchport access vlan ${iface.accessVlan}`)
      if (iface.nativeVlan !== 1) lines.push(` switchport trunk native vlan ${iface.nativeVlan}`)
      if (iface.allowedVlans !== 'all') {
        lines.push(` switchport trunk allowed vlan ${formatVlanList(iface.allowedVlans!)}`)
      }
      lines.push(` switchport mode ${iface.mode}`)
    }
    if (iface.shutdown) lines.push(' shutdown')
    lines.push('!')
  }
  for (const r of device.routes ?? []) lines.push(`ip route ${r.network} ${r.mask} ${r.nextHop}`)
  if (device.routes?.length) lines.push('!')
  return [...lines, 'end'].join('\n')
}

export function hostConfig(device: DeviceConfig, all = false): string {
  const iface = device.interfaces[0]!
  const row = (label: string, value = '') =>
    `   ${label.padEnd(36, label.length % 2 ? ' .' : '. ')}: ${value}`.trimEnd()
  return [
    `${iface.name}:`,
    '',
    ...(all ? [row('Physical Address', iface.mac)] : []),
    row('IPv4 Address', iface.ip),
    row('Subnet Mask', iface.mask),
    row('Default Gateway', device.gateway),
  ].join('\n')
}

export function hostArp(net: Network, device: DeviceConfig): string {
  const entries = net.arpTable(device.id)
  if (!entries.length) return 'No ARP Entries Found.'
  return table([['  Internet Address', 'Physical Address'], ...entries.map((e) => [`  ${e.ip}`, e.mac])], [24, 18])
}

const storm = (net: Network): string =>
  net.trace.some((e) => e.action === 'storm') ? '\n%STORM: frames are looping between switches' : ''

export function routerPing(net: Network, device: DeviceConfig, ip: string): string {
  const results = net.ping(device.id, ip)
  const marks = results.map((r) => ({ reply: '!', unreachable: 'U', 'ttl-exceeded': '&', timeout: '.', 'no-route': '.' })[r.status])
  const ok = results.filter((r) => r.status === 'reply').length
  return [
    `Sending 5, 100-byte ICMP Echos to ${ip}, timeout is 2 seconds:`,
    marks.join(''),
    `Success rate is ${(ok / results.length) * 100} percent (${ok}/${results.length})${storm(net)}`,
  ].join('\n')
}

export function hostPing(net: Network, device: DeviceConfig, ip: string): string {
  const results = net.ping(device.id, ip, 4)
  const line = (r: ProbeResult): string => {
    if (r.status === 'reply') return `Reply from ${r.from}: bytes=32`
    if (r.status === 'unreachable') return `Reply from ${r.from}: Destination host unreachable.`
    if (r.status === 'ttl-exceeded') return `Reply from ${r.from}: TTL expired in transit.`
    return r.status === 'no-route' ? 'PING: transmit failed. General failure.' : 'Request timed out.'
  }
  const ok = results.filter((r) => r.status === 'reply').length
  const lost = results.length - ok
  return [
    `Pinging ${ip} with 32 bytes of data:`,
    ...results.map(line),
    '',
    `Packets: Sent = ${results.length}, Received = ${ok}, Lost = ${lost} (${(lost / results.length) * 100}% loss)${storm(net)}`,
  ].join('\n')
}

export function traceroute(net: Network, device: DeviceConfig, ip: string): string {
  const hops = net.traceroute(device.id, ip).map((hop, i) => {
    const text = 'from' in hop ? `${hop.from}${hop.status === 'unreachable' ? '  !H' : ''}` : hop.status === 'no-route' ? 'no route' : '*'
    return `${String(i + 1).padStart(3)}  ${text}`
  })
  return [`Tracing the route to ${ip}, 10 hops max`, ...hops].join('\n')
}
