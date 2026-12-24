import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { agentApi } from '../src/main/agents.ts'
import type { Computer } from '../src/main/agents.ts'

const root = mkdtempSync(join(tmpdir(), 'packetfall-agents-'))
after(() => rmSync(root, { recursive: true, force: true }))

/** A made-up computer with nothing on it. */
function computer(name: string, more: Partial<Computer> = {}) {
  const home = join(root, name)
  mkdirSync(home)
  const at: Computer = { home, appData: home, env: { PATH: '' }, program: '/apps/Packetfall', server: '/apps/mcp.js', copy() {}, ...more }
  const file = join(home, 'Claude', 'claude_desktop_config.json')
  return { at, file, api: agentApi(() => at), read: () => JSON.parse(readFileSync(file, 'utf8')) }
}
const installClaude = (file: string, text?: string) => {
  mkdirSync(join(file, '..'))
  if (text !== undefined) writeFileSync(file, text, { mode: 0o600 })
}
const LAUNCH = { command: '/apps/Packetfall', args: ['/apps/mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1' } }

test('connecting the Claude app keeps everything else in its settings', async () => {
  const { api, file, read } = computer('keeps')
  installClaude(file, JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }))
  assert.equal((await api.agents()).agents[0]!.state, 'ready')
  assert.equal((await api.connectAgent('claude-desktop')).agents[0]!.state, 'connected')
  assert.deepEqual(read(), { theme: 'dark', mcpServers: { other: { command: 'x' }, packetfall: LAUNCH } })
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
})

test('a settings file that is missing or empty is fine', async () => {
  for (const [name, text] of [['missing'], ['empty', '']] as const) {
    const { api, file, read } = computer(name)
    installClaude(file, text)
    await api.connectAgent('claude-desktop')
    assert.deepEqual(read(), { mcpServers: { packetfall: LAUNCH } })
  }
})

test('a settings file with a mistake in it is left exactly as it was', async () => {
  for (const [i, text] of ['{ "mcpServers": { }, oops', '[]', '{"mcpServers":[]}'].entries()) {
    const { api, file } = computer(`mistake-${i}`)
    installClaude(file, text)
    await assert.rejects(api.connectAgent('claude-desktop'), /left it alone/)
    assert.equal(readFileSync(file, 'utf8'), text)
  }
})

test('an agent has to be connected again after the app moves', async () => {
  const { at, api, file, read } = computer('moves')
  installClaude(file)
  await api.connectAgent('claude-desktop')
  at.program = '/elsewhere/Packetfall'
  assert.equal((await api.agents()).agents[0]!.state, 'ready')
  await api.connectAgent('claude-desktop')
  assert.equal(read().mcpServers.packetfall.command, '/elsewhere/Packetfall')
})

test('an agent uses the same lab folder as the app', async () => {
  const { api } = computer('folder', { env: { PATH: '', PACKETFALL_HOME: '/labs' } })
  assert.equal(JSON.parse((await api.agents()).settings).mcpServers.packetfall.env.PACKETFALL_HOME, '/labs')
})

test('Claude Code is set up through its own command', { skip: process.platform === 'win32' && 'needs a shell script' }, async () => {
  const { at, api } = computer('code')
  const bin = join(at.home, '.local', 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nprintf '%s|' "$@" >> '${at.home}/calls'\necho >> '${at.home}/calls'\n`)
  chmodSync(join(bin, 'claude'), 0o755)
  const calls = () => readFileSync(join(at.home, 'calls'), 'utf8').trim().split('\n')
  const add = 'mcp|add|packetfall|--scope|user|--env|ELECTRON_RUN_AS_NODE=1|--|/apps/Packetfall|/apps/mcp.js|'

  assert.equal((await api.agents()).agents[1]!.state, 'ready')
  await api.connectAgent('claude-code')
  assert.deepEqual(calls(), [add])

  // An entry from before the app moved has to go first.
  writeFileSync(join(at.home, '.claude.json'), JSON.stringify({ mcpServers: { packetfall: { ...LAUNCH, command: '/old', type: 'stdio' } } }))
  await api.connectAgent('claude-code')
  assert.deepEqual(calls().slice(1), ['mcp|remove|packetfall|--scope|user|', add])

  writeFileSync(join(at.home, '.claude.json'), JSON.stringify({ mcpServers: { packetfall: { ...LAUNCH, type: 'stdio' } } }))
  assert.equal((await api.agents()).agents[1]!.state, 'connected')

  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "not today" >&2\nexit 1\n')
  await assert.rejects(api.connectAgent('claude-code'), /didn't accept the connection\. not today/)
})
