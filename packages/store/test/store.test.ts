import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { createLab, injectFault, TEMPLATES } from '@packetfall/engine'
import { LabStore } from '../src/index.ts'

const root = mkdtempSync(join(tmpdir(), 'packetfall-store-'))
after(() => rmSync(root, { recursive: true, force: true }))
const store = new LabStore(join(root, 'labs'))

/** Run code against the same store in another process, the way an agent's MCP server does. */
const elsewhere = (code: string) =>
  spawn(
    process.execPath,
    ['--input-type=module', '-e', `import { LabStore } from ${JSON.stringify(new URL('../src/index.ts', import.meta.url).href)}\nconst store = new LabStore(${JSON.stringify(store.root)})\n${code}`],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  )

const make = (title: string) => {
  const lab = injectFault(createLab({ id: store.newId(title), title, spec: TEMPLATES['branch-office']!.spec }), { seed: 3 })
  store.save(lab)
  return lab
}

test('a lab survives saving and loading', () => {
  const lab = make('Printer is down!')
  assert.match(lab.id, /^printer-is-down-[0-9a-f]{6}$/)
  assert.deepEqual(store.load(lab.id), lab)
})

test('the player starts from the broken network, and progress does not change the lab', () => {
  const lab = make('Progress')
  const mine = store.network(lab)
  assert.deepEqual(mine, lab.broken)
  mine.devices[0]!.hostname = 'CHANGED'
  store.saveNetwork(lab.id, mine)
  assert.equal(store.network(lab).devices[0]!.hostname, 'CHANGED')
  assert.deepEqual(store.load(lab.id), lab)
})

test('hints go in order and stop at the last one', () => {
  const lab = make('Hints')
  const numbers = [1, 2, 3, 4].map(() => store.nextHint(lab).number)
  assert.deepEqual(numbers, [1, 2, 3, 3])
  assert.equal(store.hintsUsed(lab.id), 3)
})

test('a lab id cannot point outside the store', () => {
  for (const id of ['../secrets', '..', 'a/b', 'a\\b', '', 'C:']) assert.throws(() => store.load(id), /not a lab id/, id)
  assert.equal(existsSync(join(root, 'secrets')), false)
})

test('an unknown lab is a clear error, and an empty store lists nothing', () => {
  assert.throws(() => store.load('nope'), /no lab called nope/)
  assert.deepEqual(new LabStore(join(root, 'empty')).list(), [])
})

test('grading reads the saved network, and names the cause only once it is fixed', () => {
  const lab = make('Grading')
  const before = store.grade(lab)
  assert.equal(before.solved, false)
  assert.ok(before.passing < before.total && before.failing.length > 0)
  assert.equal('cause' in before, false)
  store.saveNetwork(lab.id, lab.baseline)
  assert.deepEqual([store.grade(lab).solved, store.grade(lab).cause, store.status(lab)], [true, lab.fault!.cause, 'solved'])
})

test('a random lab is broken, fits the tier and gets a title that gives nothing away', () => {
  for (const tier of [1, 2, 3] as const) {
    const lab = store.createRandom(tier)
    assert.equal(lab.fault!.tier, tier)
    assert.equal(store.status(lab), 'broken')
    assert.match(lab.title, /can't/)
    assert.doesNotMatch(lab.title, /vlan|mask|gateway|route|shut|SW\d|R\d/i)
  }
})

test('moved devices are remembered without touching the lab or the network', () => {
  const lab = make('Map')
  assert.deepEqual(store.positions(lab.id), {})
  store.savePositions(lab.id, { SW1: { x: 10, y: -20 } })
  assert.deepEqual(store.positions(lab.id), { SW1: { x: 10, y: -20 } })
  assert.deepEqual(store.load(lab.id), lab)
  assert.deepEqual(store.network(lab), lab.broken)
})

test('watching reports changes from other programs, and not our own', async () => {
  const lab = make('Watched')
  // Let the system finish reporting the files written above.
  await wait(200)
  let changes = 0
  const stop = store.watch(() => changes++)
  try {
    store.savePositions(lab.id, { SW1: { x: 1, y: 1 } })
    await wait(300)
    assert.equal(changes, 0)
    await once(elsewhere(`store.nextHint(store.load('${lab.id}'))`), 'exit')
    for (let i = 0; i < 40 && !changes; i++) await wait(50)
    assert.ok(changes > 0)
    assert.equal(store.hintsUsed(lab.id), 1)
  } finally {
    stop()
  }
})

test('a lab can be read while another program is writing it', async () => {
  const lab = make('Busy')
  const writer = elsewhere(`const lab = store.load('${lab.id}'); for (let i = 0; i < 300; i++) store.save({ ...lab, ticket: 'Ticket ' + i })`)
  const done = once(writer, 'exit')
  let reads = 0
  while (writer.exitCode === null) {
    assert.equal(store.load(lab.id).title, 'Busy')
    if (++reads % 20 === 0) await wait(1)
  }
  assert.deepEqual(await done, [0, null])
  assert.equal(store.load(lab.id).ticket, 'Ticket 299')
})
