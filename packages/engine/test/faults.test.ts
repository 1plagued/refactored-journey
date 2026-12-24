import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FAULT_TYPES, findFaults } from '../src/faults.ts'
import { applyFix, checkGoals, createLab, describeFailures, injectFault, LabError, proveLab, symptoms } from '../src/lab.ts'
import { seeded } from '../src/random.ts'
import { TEMPLATES } from '../src/templates.ts'
import { office } from './helpers.ts'

for (const type of FAULT_TYPES) {
  test(`${type}: every place it can be applied is proven, and its fix restores the exact config`, () => {
    const lab = office()
    const found = findFaults(lab.baseline, type, seeded(1))
    assert.ok(found.length > 0)
    for (const option of found) {
      assert.equal(proveLab(lab.baseline, lab.goals, option), undefined, option.fault.cause)
      const fixed = applyFix(option.broken, option.fault)
      // Routes may come back in another order, which changes nothing.
      const sorted = structuredClone([fixed, lab.baseline])
      for (const d of sorted.flatMap((c) => c.devices)) d.routes?.sort((a, b) => a.network.localeCompare(b.network))
      assert.deepEqual(sorted[0], sorted[1], option.fault.cause)
    }
  })
}

test('the same seed gives the same fault, and seeds give variety', () => {
  const cause = (seed: number) => injectFault(office(), { seed }).fault!.cause
  assert.equal(cause(42), cause(42))
  assert.ok(new Set(Array.from({ length: 30 }, (_, seed) => cause(seed))).size > 10)
})

test('a request narrows the fault', () => {
  for (let seed = 0; seed < 10; seed++) {
    assert.equal(injectFault(office(), { type: 'wrong-vlan', seed }).fault!.type, 'wrong-vlan')
    assert.equal(injectFault(office(), { tier: 3, seed }).fault!.type, 'missing-route')
    assert.equal(injectFault(office(), { device: 'SW2', seed }).fault!.device, 'SW2')
  }
})

test('requests that cannot be met say why', () => {
  assert.throws(() => injectFault(office(), { device: 'NOPE', seed: 1 }), /no device called NOPE/)
  assert.throws(() => injectFault(office(), { type: 'wrong-vlan', device: 'R1', seed: 1 }), /No fault that fits/)
  assert.throws(() => injectFault(office(), { type: 'wrong-vlan', tier: 1, seed: 1 }), /tier 2 fault, not tier 1/)
  assert.throws(() => injectFault(injectFault(office(), { seed: 1 }), { seed: 2 }), /already broken/)
})

test('a fault nobody would notice is not proven', () => {
  const { baseline, goals } = office()
  const unnoticed = { broken: baseline, fault: injectFault(office(), { seed: 1 }).fault! }
  assert.match(proveLab(baseline, goals, unnoticed)!, /no visible effect/)
})

test('a fix that does not work is not proven', () => {
  const { baseline, goals } = office()
  const lab = injectFault(office(), { type: 'wrong-vlan', seed: 1 })
  const wrongFix = { broken: lab.broken!, fault: { ...lab.fault!, fix: ['hostname STILL-BROKEN'] } }
  assert.match(proveLab(baseline, goals, wrongFix)!, /does not bring everything back/)
})

test('a network that never worked cannot become a lab', () => {
  const spec = structuredClone(TEMPLATES['branch-office']!.spec)
  spec.devices.find((d) => d.id === 'R2')!.routes = []
  assert.throws(() => createLab({ id: 'x', title: 'x', spec }), (e: Error) => e instanceof LabError && /PRINT-SRV can't reach ACCT-PC1 \(192\.168\.10\.11\)/.test(e.message))
})

test('isolated hosts must stay apart, so opening everything up is not a fix', () => {
  const spec = structuredClone(TEMPLATES['branch-office']!.spec)
  spec.devices.push({ id: 'GUEST', kind: 'host', interfaces: [{ name: 'Fa0', ip: '192.168.10.99', mask: '255.255.255.0' }] })
  const sw1 = spec.devices.find((d) => d.id === 'SW1')!
  sw1.vlans!.push({ id: 66, name: 'GUEST' })
  sw1.interfaces.push({ name: 'Fa0/9', accessVlan: 66 })
  spec.links.push({ a: { device: 'GUEST', iface: 'Fa0' }, b: { device: 'SW1', iface: 'Fa0/9' } })
  const others = spec.devices.filter((d) => d.kind === 'host' && d.id !== 'GUEST').map((d): [string, string] => ['GUEST', d.id])
  const lab = createLab({ id: 'x', title: 'x', spec, isolated: others })
  const opened = structuredClone(lab.baseline)
  opened.devices.find((d) => d.id === 'SW1')!.interfaces.find((i) => i.name === 'FastEthernet0/9')!.accessVlan = 10
  assert.ok(checkGoals(opened, lab.goals).some((g) => g.expect === 'blocked' && !g.ok))
})

test('symptoms never mention the cause', () => {
  for (let seed = 0; seed < 20; seed++) {
    const lab = injectFault(office(), { seed })
    for (const line of [...symptoms(lab), lab.ticket]) assert.doesNotMatch(line, /vlan|mask|gateway|route|shut|SW\d|R\d/i)
  }
})

test('failures are grouped under the machine that is worst off', () => {
  const lab = injectFault(office(), { type: 'wrong-vlan', device: 'SW2', seed: 5 })
  const [only, ...rest] = describeFailures(checkGoals(lab.broken!, lab.goals), lab.baseline)
  assert.equal(rest.length, 0)
  assert.match(only!, /^(ACCT|SALES)-PC2 can't reach .+, .+ or FILE-SRV \(192\.168\.50\.20\)\.$/)
})
