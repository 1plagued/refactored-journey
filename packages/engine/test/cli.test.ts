import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatVlanList, parseVlanList } from '../src/cli/parse.ts'
import { getInterface } from '../src/model.ts'
import { consoleOn } from './helpers.ts'

test('commands can be shortened while they stay unique', () => {
  const { session, type } = consoleOn('R1')
  type('en', 'conf t', 'int g0/0')
  assert.equal(session.prompt, 'R1(config-if)#')
  assert.equal(type('end', 'sh ip int br')[1], type('show ip interface brief')[0])
})

test('an interface name works with or without the space', () => {
  const { session, type } = consoleOn('R1')
  type('en', 'conf t', 'interface GigabitEthernet 0/1', 'desc uplink to g 0/9')
  assert.equal(session.prompt, 'R1(config-if)#')
  assert.match(type('do sh int gi 0/1')[0]!, /Description: uplink to g 0\/9/)
})

test('mistakes get the matching error', () => {
  const { type } = consoleOn('R1')
  assert.match(type('e')[0]!, /Ambiguous command/)
  assert.equal(type('show ip')[0], '% Incomplete command.')
  // The caret sits under the first wrong word, counting the prompt.
  assert.equal(type('show ip rout x')[0]!.split('\n')[0], `${' '.repeat('R1>show ip rout '.length)}^`)
  assert.match(type('configure terminal')[0]!, /Invalid input/)
})

test('? lists what can come next, or what a word could become', () => {
  const { type } = consoleOn('SW1')
  assert.match(type('show ?')[0]!, /^ {2}vlan/m)
  assert.equal(type('en', 'co?')[1], 'configure  copy')
  assert.match(type('show vlan ?')[0]!, /<cr>/)
  assert.match(type('conf t', 'interface ?')[1]!, /such as g0\/1/)
})

test('Tab offers the words that fit', () => {
  const { session } = consoleOn('SW1')
  assert.deepEqual(session.complete('sh'), ['show'])
  assert.deepEqual(session.complete('show i'), ['interfaces', 'ip'])
  assert.deepEqual(session.complete('show nothing '), [])
})

test('global commands work from interface mode, and do runs show commands', () => {
  const { net, session, type } = consoleOn('R1')
  type('en', 'conf t', 'int g0/0', 'ip route 10.50.0.0 255.255.0.0 10.0.0.2')
  assert.equal(net.device('R1').routes!.length, 2)
  assert.match(type('do show ip route')[0]!, /10\.50\.0\.0\/16 \[1\/0\] via 10\.0\.0\.2/)
  type('interface g0/1')
  assert.equal(session.prompt, 'R1(config-if)#')
})

test('a router refuses addresses and routes that make no sense', () => {
  const { type } = consoleOn('R1')
  type('en', 'conf t', 'int g0/0')
  assert.match(type('ip address 192.168.10.0 255.255.255.0')[0]!, /Bad mask/)
  assert.match(type('ip address 192.168.20.9 255.255.255.0')[0]!, /overlaps with GigabitEthernet0\/1/)
  assert.match(type('ip address 192.168.10.1 255.0.255.0')[0]!, /Invalid input/)
  assert.match(type('ip route 192.168.60.5 255.255.255.0 10.0.0.2')[0]!, /Inconsistent address and mask/)
})

test('shutdown and no shutdown change the link', () => {
  const { net, type } = consoleOn('R1')
  type('en', 'conf t', 'int g0/2')
  assert.match(type('shut')[0]!, /administratively down/)
  assert.equal(net.isUp('R2', 'GigabitEthernet0/0'), false)
  assert.match(type('no shut')[0]!, /changed state to up/)
})

test('switchport commands edit VLANs, and add keeps the ones already allowed', () => {
  const { net, type } = consoleOn('SW1')
  type('en', 'conf t', 'int g0/3', 'switchport trunk allowed vlan add 30-32')
  const trunk = () => getInterface(net.device('SW1'), 'GigabitEthernet0/3').allowedVlans
  assert.deepEqual(trunk(), [10, 20, 30, 31, 32])
  type('sw tr al vl rem 31')
  assert.deepEqual(trunk(), [10, 20, 30, 32])
  // Forgetting "add" replaces the list, the way it does on a real switch.
  type('switchport trunk allowed vlan 40')
  assert.deepEqual(trunk(), [40])
  assert.match(type('int f0/1', 'switchport access vlan 77')[1]!, /Creating vlan 77/)
  assert.ok(net.device('SW1').vlans!.some((v) => v.id === 77))
})

test('deleting a VLAN cuts off the ports still in it', () => {
  const { net, type } = consoleOn('SW2')
  type('en', 'conf t', 'no vlan 10')
  assert.equal(net.ping('ACCT-PC2', '192.168.10.1').some((r) => r.status === 'reply'), false)
})

test('running-config can be typed back in to rebuild the device', () => {
  for (const id of ['SW1', 'SW2', 'R1', 'R2']) {
    const source = consoleOn(id)
    const text = source.type('en', 'show run')[1]!
    const copy = consoleOn(id)
    for (const iface of copy.net.device(id).interfaces) {
      if (iface.ip) (delete iface.ip, delete iface.mask)
      if (iface.mode) Object.assign(iface, { mode: 'access', accessVlan: 1, allowedVlans: 'all' })
      delete iface.description
    }
    const device = copy.net.device(id)
    if (device.routes) device.routes = []
    if (device.vlans) device.vlans = [{ id: 1, name: 'default' }]
    copy.type('en', 'conf t')
    for (const line of text.split('\n').filter((l) => l !== '!')) {
      assert.doesNotMatch(copy.session.exec(line.trim()), /%/, line)
    }
    assert.deepEqual(copy.net.device(id), source.net.device(id))
  }
})

test('a host shows and changes its settings with ipconfig', () => {
  const { net, session, type } = consoleOn('ACCT-PC1')
  assert.equal(session.prompt, 'C:\\> ')
  assert.match(type('ipconfig')[0]!, /Default Gateway.*: 192\.168\.10\.1/)
  assert.match(type('ipconfig 192.168.10.50 255.255.255.0 192.168.99.1')[0]!, /not in the same subnet/)
  assert.match(type('ping 192.168.50.10')[0]!, /transmit failed/)
  type('ipconfig 192.168.10.50 255.255.255.0 192.168.10.1')
  assert.equal(net.ping('ACCT-PC1', '192.168.50.10').at(-1)!.status, 'reply')
})

test('show mac address-table fills in as traffic flows', () => {
  const { net, type } = consoleOn('SW1')
  assert.match(type('show mac address-table')[0]!, /criterion: 0/)
  net.ping('ACCT-PC1', '192.168.10.12')
  assert.match(type('show mac address-table')[0]!, /0200\.0000\.0101 +DYNAMIC +Fa0\/1/)
})

test('VLAN lists survive a round trip', () => {
  assert.deepEqual(parseVlanList('10,20-22'), [10, 20, 21, 22])
  assert.equal(formatVlanList([10, 20, 21, 22]), '10,20-22')
  for (const bad of ['0', '4095', '20-10', '10,', 'x']) assert.equal(parseVlanList(bad), undefined, bad)
})
