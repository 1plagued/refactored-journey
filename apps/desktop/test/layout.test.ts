import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildNetwork, TEMPLATES } from '@packetfall/engine'
import type { NetworkSpec } from '@packetfall/engine'
import { layout } from '../src/renderer/layout.ts'

const place = (spec: NetworkSpec) => {
  const { devices, links } = buildNetwork(spec)
  return layout(devices, links)
}
const distinct = (points: Map<string, { x: number; y: number }>) =>
  new Set([...points.values()].map((p) => `${p.x},${p.y}`)).size

test('routers sit on top, with every device somewhere of its own', () => {
  const points = place(TEMPLATES['branch-office']!.spec)
  assert.equal(points.size, 11)
  assert.equal(distinct(points), 11)
  assert.deepEqual([points.get('R1')!.y, points.get('R2')!.y], [0, 0])
  assert.ok(points.get('ACCT-PC2')!.y > points.get('SW2')!.y)
})

test('networks with no router, loops or loose devices still get a layout', () => {
  const pc = (id: string) => ({ id, kind: 'host' as const, interfaces: [{ name: 'Fa0' }] })
  const sw = (id: string) => ({ id, kind: 'switch' as const, interfaces: [{ name: 'Fa0/1' }, { name: 'Gi0/1' }, { name: 'Gi0/2' }] })
  const points = place({
    devices: [pc('A'), sw('X'), sw('Y'), pc('LOOSE')],
    links: [
      { a: { device: 'A', iface: 'Fa0' }, b: { device: 'X', iface: 'Fa0/1' } },
      { a: { device: 'X', iface: 'Gi0/1' }, b: { device: 'Y', iface: 'Gi0/1' } },
      { a: { device: 'X', iface: 'Gi0/2' }, b: { device: 'Y', iface: 'Gi0/2' } },
    ],
  })
  assert.equal(distinct(points), 4)
  assert.equal(points.get('X')!.y, 0)
})
