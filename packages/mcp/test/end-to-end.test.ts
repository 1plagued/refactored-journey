import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { LabStore } from '@packetfall/store'

const home = mkdtempSync(join(tmpdir(), 'packetfall-mcp-'))
const script = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const env = { ...(process.env as Record<string, string>), PACKETFALL_HOME: home }
const client = new Client({ name: 'test', version: '1' })

before(() =>
  client.connect(
    new StdioClientTransport({ command: process.execPath, args: [script('../src/main.ts')], env, stderr: 'ignore' }),
  ),
)
after(async () => {
  await client.close()
  rmSync(home, { recursive: true, force: true })
})

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { text: string }[])[0]!.text
  return { failed: result.isError === true, text, data: result.isError ? undefined : JSON.parse(text) }
}

/** Play a lab the way a person does: a separate process reading typed lines. */
function playLab(labId: string, lines: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script('../../play/src/main.ts'), labId], { env })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve(output) : reject(new Error(`exit ${code}\n${output}`))))
    child.stdin.end(`${lines.join('\n')}\n`)
  })
}

test('an agent breaks a network, a player fixes it in the CLI, and the agent sees it graded', async () => {
  const made = await call('create_topology', { title: 'Accounting is offline', template: 'branch-office' })
  const labId = made.data.labId as string
  assert.equal(made.data.status, 'healthy')

  const broken = await call('inject_fault', { labId, type: 'wrong-vlan', device: 'SW2', seed: 5 })
  assert.ok(broken.data.symptoms.length > 0)
  assert.doesNotMatch(broken.text, /vlan|SW2/i)

  const ticket = "Nothing opens on my PC and it's month end. HELP."
  await call('write_ticket', { labId, ticket })
  const before = await call('check_solution', { labId })
  assert.equal(before.data.solved, false)
  assert.equal('cause' in before.data, false)

  // The player's own CLI commands, taken from the lab file the way the engine proved it.
  const { fault } = new LabStore(join(home, 'labs')).load(labId)
  const output = await playLab(labId, ['check', fault!.device, 'enable', 'configure terminal', ...fault!.fix, 'end', 'exit', 'check', 'quit'])
  assert.ok(output.includes(ticket))
  assert.match(output, /Not yet\. \d+ of 15 checks pass/)
  assert.match(output, /Fixed\. All 15 checks pass, with 0 hints used/)

  const graded = await call('check_solution', { labId })
  assert.equal(graded.data.solved, true)
  assert.match(graded.data.cause, /VLAN/)
  assert.equal((await call('list_labs')).data.find((l: { labId: string }) => l.labId === labId).status, 'solved')
})

test('an agent can bring its own network', async () => {
  const pc = (id: string, ip: string) => ({ id, kind: 'host', interfaces: [{ name: 'Fa0', ip, mask: '255.255.255.0' }] })
  const cable = (device: string, port: string) => ({ a: { device, iface: 'Fa0' }, b: { device: 'SW', iface: port } })
  const topology = {
    devices: [pc('A', '10.0.0.1'), pc('B', '10.0.0.2'), { id: 'SW', kind: 'switch', interfaces: [{ name: 'Fa0/1' }, { name: 'Fa0/2' }] }],
    links: [cable('A', 'Fa0/1'), cable('B', 'Fa0/2')],
  }
  const made = await call('create_topology', { title: 'Tiny', topology })
  assert.equal((await call('inject_fault', { labId: made.data.labId })).data.symptoms.length, 1)

  topology.devices[1] = pc('B', '10.0.5.2')
  const bad = await call('create_topology', { title: 'Tiny', topology })
  assert.equal(bad.failed, true)
  assert.match(bad.text, /A can't reach B/)
})

test('mistakes come back as errors the agent can act on', async () => {
  assert.match((await call('create_topology', { title: 'x' })).text, /either a template or a topology/)
  assert.match((await call('check_solution', { labId: 'missing' })).text, /no lab called missing/)
  assert.match((await call('give_hint', { labId: '../../etc' })).text, /not a lab id/)
  const healthy = await call('create_topology', { title: 'x', template: 'branch-office' })
  assert.match((await call('write_ticket', { labId: healthy.data.labId, ticket: 'x' })).text, /inject_fault first/)
  assert.match((await call('check_solution', { labId: healthy.data.labId })).text, /not been broken yet/)
})

test('breaking a network the player already changed still leaves it broken', async () => {
  const { labId } = (await call('create_topology', { title: 'Early bird', template: 'branch-office' })).data
  const store = new LabStore(join(home, 'labs'))
  const mine = store.network(store.load(labId))
  mine.devices[0]!.hostname = 'MINE'
  store.saveNetwork(labId, mine)
  await call('inject_fault', { labId, seed: 1 })
  assert.equal((await call('check_solution', { labId })).data.solved, false)
})
