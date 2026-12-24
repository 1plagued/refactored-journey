import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildNetwork, SpecError } from '../src/model.ts'
import type { NetworkSpec } from '../src/model.ts'
import { Network } from '../src/network.ts'

const MASK = '255.255.255.0'
const host = (id: string, ip: string, gateway?: string, mask = MASK) => ({
  id,
  kind: 'host' as const,
  interfaces: [{ name: 'Fa0', ip, mask }],
  ...(gateway && { gateway }),
})
const cable = (a: string, b: string) => {
  const end = (text: string) => ({ device: text.split(' ')[0]!, iface: text.split(' ')[1]! })
  return { a: end(a), b: end(b) }
}
const net = (spec: NetworkSpec) => new Network(buildNetwork(spec))
const statuses = (n: Network, from: string, to: string, count?: number) => n.ping(from, to, count).map((r) => r.status)

/** A, B and C on one switch. C is in another VLAN when asked. */
const oneSwitch = (vlanOfC = 1) =>
  net({
    devices: [
      host('A', '10.0.0.1'),
      host('B', '10.0.0.2'),
      host('C', '10.0.0.3'),
      {
        id: 'SW',
        kind: 'switch',
        vlans: [{ id: 20 }],
        interfaces: [{ name: 'Fa0/1' }, { name: 'Fa0/2' }, { name: 'Fa0/3', accessVlan: vlanOfC }],
      },
    ],
    links: [cable('A Fa0', 'SW Fa0/1'), cable('B Fa0', 'SW Fa0/2'), cable('C Fa0', 'SW Fa0/3')],
  })

/** A -- R1 -- R2 -- B */
const twoRouters = (r2Routes = [{ network: '10.1.0.0', mask: MASK, nextHop: '10.9.0.1' }]) =>
  net({
    devices: [
      host('A', '10.1.0.10', '10.1.0.1'),
      host('B', '10.2.0.10', '10.2.0.1'),
      {
        id: 'R1',
        kind: 'router',
        interfaces: [
          { name: 'Gi0/0', ip: '10.1.0.1', mask: MASK },
          { name: 'Gi0/1', ip: '10.9.0.1', mask: MASK },
        ],
        routes: [{ network: '10.2.0.0', mask: MASK, nextHop: '10.9.0.2' }],
      },
      {
        id: 'R2',
        kind: 'router',
        interfaces: [
          { name: 'Gi0/0', ip: '10.2.0.1', mask: MASK },
          { name: 'Gi0/1', ip: '10.9.0.2', mask: MASK },
        ],
        routes: r2Routes,
      },
    ],
    links: [cable('A Fa0', 'R1 Gi0/0'), cable('B Fa0', 'R2 Gi0/0'), cable('R1 Gi0/1', 'R2 Gi0/1')],
  })

test('a switch learns the source MAC, then stops flooding', () => {
  const n = oneSwitch()
  assert.deepEqual(statuses(n, 'A', '10.0.0.2', 1), ['reply'])
  assert.deepEqual(n.macTable('SW').map((e) => e.iface).sort(), ['FastEthernet0/1', 'FastEthernet0/2'])
  n.probe('A', '10.0.0.2')
  assert.equal(n.trace.some((e) => e.action === 'flood'), false)
})

test('an unknown destination is flooded to every other port in the VLAN', () => {
  const n = oneSwitch()
  n.probe('A', '10.0.0.2')
  n.clearTables('SW')
  n.probe('A', '10.0.0.2')
  const flood = n.trace.find((e) => e.action === 'flood')
  assert.match(flood!.detail, /unknown destination in VLAN 1 to 2 port\(s\)/)
})

test('VLANs keep hosts on the same switch apart', () => {
  const n = oneSwitch(20)
  assert.deepEqual(statuses(n, 'A', '10.0.0.3', 2), ['timeout', 'timeout'])
  assert.deepEqual(statuses(n, 'A', '10.0.0.2', 1), ['reply'])
})

const trunked = (allowed: number[] | 'all', nativeOnY = 1) =>
  net({
    devices: [
      host('A', '10.0.0.1'),
      host('B', '10.0.0.2'),
      ...['X', 'Y'].map((id) => ({
        id,
        kind: 'switch' as const,
        vlans: [{ id: 10 }, { id: 99 }],
        interfaces: [
          { name: 'Fa0/1', accessVlan: 10 },
          { name: 'Gi0/1', mode: 'trunk' as const, allowedVlans: allowed, nativeVlan: id === 'Y' ? nativeOnY : 1 },
        ],
      })),
    ],
    links: [cable('A Fa0', 'X Fa0/1'), cable('B Fa0', 'Y Fa0/1'), cable('X Gi0/1', 'Y Gi0/1')],
  })

test('a trunk carries only the VLANs it allows', () => {
  assert.deepEqual(statuses(trunked('all'), 'A', '10.0.0.2', 1), ['reply'])
  assert.deepEqual(statuses(trunked([10]), 'A', '10.0.0.2', 1), ['reply'])
  assert.deepEqual(statuses(trunked([99]), 'A', '10.0.0.2', 1), ['timeout'])
})

test('a native VLAN mismatch breaks only the VLAN sent untagged', () => {
  assert.deepEqual(statuses(trunked('all', 99), 'A', '10.0.0.2', 1), ['reply'])
  assert.deepEqual(statuses(trunked('all', 10), 'A', '10.0.0.2', 1), ['timeout'])
})

test('packets cross two routers, losing one ping per router that has to ARP', () => {
  const n = twoRouters()
  assert.deepEqual(statuses(n, 'A', '10.2.0.10'), ['timeout', 'timeout', 'reply', 'reply', 'reply'])
})

test('a missing return route loses the reply, not the request', () => {
  const n = twoRouters([])
  assert.equal(statuses(n, 'A', '10.2.0.10').includes('reply'), false)
  assert.ok(n.trace.some((e) => e.device === 'B' && e.action === 'receive' && e.detail.startsWith('echo')))
  assert.ok(n.trace.some((e) => e.device === 'R2' && e.action === 'drop' && e.detail.includes('no route')))
})

test('a router with no route answers unreachable', () => {
  assert.deepEqual(statuses(twoRouters(), 'A', '172.16.0.1').at(-1), 'unreachable')
})

test('traceroute lists each router, then the destination', () => {
  const hops = twoRouters().traceroute('A', '10.2.0.10')
  assert.deepEqual(hops.map((h) => 'from' in h && h.from), ['10.1.0.1', '10.9.0.2', '10.2.0.10'])
})

test('the longest matching prefix wins', () => {
  const n = twoRouters()
  n.device('R1').routes!.push({ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.1.0.10' })
  assert.equal(statuses(n, 'A', '10.2.0.10').at(-1), 'reply')
  assert.deepEqual(n.routes('R1').at(-1)!.network, '0.0.0.0')
})

test('two routers pointing at each other run out of TTL instead of looping forever', () => {
  const n = twoRouters([{ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.9.0.1' }])
  n.device('R1').routes!.push({ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.9.0.2' })
  assert.equal(statuses(n, 'A', '172.16.0.1').at(-1), 'ttl-exceeded')
})

test('a gateway outside the host subnet is unusable', () => {
  const n = twoRouters()
  n.device('A').interfaces[0]!.mask = '255.255.255.248'
  assert.deepEqual(statuses(n, 'A', '10.2.0.10', 1), ['no-route'])
})

test('shutting one end of a cable takes both ends down and removes the route', () => {
  const n = twoRouters()
  n.device('R2').interfaces[1]!.shutdown = true
  assert.equal(n.isUp('R1', 'GigabitEthernet0/1'), false)
  assert.deepEqual(n.routes('R1').map((r) => r.network), ['10.1.0.0'])
})

test('a switching loop is reported as a broadcast storm', () => {
  const ports = [{ name: 'Fa0/1' }, { name: 'Gi0/1' }, { name: 'Gi0/2' }]
  const n = net({
    devices: [
      host('A', '10.0.0.1'),
      { id: 'X', kind: 'switch', interfaces: ports },
      { id: 'Y', kind: 'switch', interfaces: ports },
    ],
    links: [cable('A Fa0', 'X Fa0/1'), cable('X Gi0/1', 'Y Gi0/1'), cable('X Gi0/2', 'Y Gi0/2')],
  })
  assert.deepEqual(statuses(n, 'A', '10.0.0.9', 1), ['timeout'])
  assert.ok(n.trace.some((e) => e.action === 'storm'))
})

test('a bad spec is rejected with every problem listed', () => {
  const spec: NetworkSpec = {
    devices: [host('A', '10.0.0.1'), host('B', '10.0.0.1'), host('C', '10.0.0.255')],
    links: [cable('A Fa0', 'Z Fa0'), cable('A Fa0', 'B Fa0')],
  }
  assert.throws(
    () => buildNetwork(spec),
    (error: unknown) => {
      assert.ok(error instanceof SpecError)
      assert.equal(error.problems.length, 4)
      return true
    },
  )
})

test('a capture records each cable crossed, in order, there and back', () => {
  const n = twoRouters()
  n.ping('A', '10.2.0.10')
  const { crossings, result } = n.captures.at(-1)!
  assert.equal(result.status, 'reply')
  assert.deepEqual(
    crossings.map((c) => `${c.tick} ${c.kind} ${c.from.device}>${c.to.device}`),
    ['1 ping A>R1', '2 ping R1>R2', '3 ping R2>B', '4 reply B>R2', '5 reply R2>R1', '6 reply R1>A'],
  )
})

test('flooded copies cross their cables at the same moment', () => {
  const n = oneSwitch()
  n.probe('A', '10.0.0.2')
  const flooded = n.captures[0]!.crossings.filter((c) => c.tick === 2)
  assert.deepEqual(flooded.map((c) => c.to.device).sort(), ['B', 'C'])
})

test('only the latest probes are kept', () => {
  const n = oneSwitch()
  n.ping('A', '10.0.0.2', 50)
  assert.equal(n.captures.length, 20)
})
