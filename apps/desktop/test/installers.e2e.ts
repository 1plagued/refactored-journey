// Installs what `npm run dist` made, the way a player would, and has an older version update itself to it.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { build } from 'electron-builder'
import { APP, launch } from './drive.ts'

type Kind = 'exe' | 'dmg' | 'AppImage' | 'deb'

const NEW = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')).version as string
const OLD = '0.0.1'
const work = mkdtempSync(join(tmpdir(), 'packetfall-installers-'))
const folders: Record<string, string> = { [NEW]: join(APP, 'dist'), [OLD]: join(work, 'old') }
after(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }))

// Installing the exe or the deb changes the computer itself, so only GitHub's throwaway machines do that.
const throwaway = Boolean(process.env['CI'])
const kinds: Kind[] =
  process.platform === 'darwin' ? ['dmg'] : process.platform === 'win32' ? (throwaway ? ['exe'] : []) : throwaway ? ['AppImage', 'deb'] : ['AppImage']
if (!kinds.length) test('installers', { skip: 'this would replace the Packetfall on your computer, so it only runs with CI set' })

/** Install a version and give back the program to start. */
function install(kind: Kind, version: string): string {
  const file = (name: string) => join(folders[version]!, name)
  // Players' folders have spaces in them.
  const apps = join(work, 'My Apps')
  mkdirSync(apps, { recursive: true })
  switch (kind) {
    case 'exe':
      execFileSync(file('Packetfall-windows.exe'), ['/S'])
      return join(process.env['LOCALAPPDATA']!, 'Programs', 'packetfall', 'Packetfall.exe')
    case 'dmg': {
      const disk = join(work, 'disk')
      const app = join(apps, 'Packetfall.app')
      execFileSync('hdiutil', ['attach', '-quiet', '-nobrowse', '-readonly', '-mountpoint', disk, file('Packetfall-mac.dmg')])
      try {
        rmSync(app, { recursive: true, force: true })
        execFileSync('ditto', [join(disk, 'Packetfall.app'), app])
      } finally {
        execFileSync('hdiutil', ['detach', '-quiet', '-force', disk])
      }
      // A broken signature is what makes macOS call an app damaged.
      execFileSync('codesign', ['--verify', '--deep', '--strict', app])
      return join(app, 'Contents', 'MacOS', 'Packetfall')
    }
    case 'AppImage': {
      const program = join(apps, 'Packetfall-linux.AppImage')
      // Linux won't write into a program that is still running, but it can be swapped for another.
      rmSync(program, { force: true })
      copyFileSync(file('Packetfall-linux.AppImage'), program)
      chmodSync(program, 0o755)
      return program
    }
    case 'deb':
      execFileSync('sudo', ['apt-get', 'install', '-y', '--allow-downgrades', file('Packetfall-linux.deb')], { stdio: 'inherit' })
      return '/opt/Packetfall/packetfall'
  }
}

/** Serves both versions like GitHub does: each in a folder named after it, and in parts when asked. */
const releases = createServer((request, response) => {
  const [, version, name] = request.url!.split('?')[0]!.split('/')
  if (/^latest.*\.yml$/.test(version!)) {
    const list = readFileSync(join(folders[NEW]!, version!), 'utf8')
    return void response.end(list.replace(/(url|path): /g, `$1: ${NEW}/`))
  }
  const file = join(folders[version!] ?? work, name ?? 'nothing')
  if (!existsSync(file)) return void response.writeHead(404).end()
  const { size } = statSync(file)
  const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '') ?? []
  const [start, end] = from === undefined ? [0, size - 1] : [Number(from), Math.min(Number(to), size - 1)]
  response.writeHead(from === undefined ? 200 : 206, {
    'content-length': end - start + 1,
    ...(from !== undefined && { 'content-range': `bytes ${start}-${end}/${size}` }),
  })
  createReadStream(file, { start, end }).pipe(response)
})
after(() => (releases.close(), releases.closeAllConnections()))

/** Build the same app as an older version that looks for updates on this machine. */
async function buildOld(): Promise<void> {
  await new Promise<void>((resolve) => releases.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(releases.address() as AddressInfo).port}`
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  await build({
    projectDir: APP,
    publish: 'never',
    // These go on top of electron-builder.ts. Objects are merged with what is there, and lists replace it.
    config: {
      extraMetadata: { version: OLD },
      directories: { output: folders[OLD]! },
      publish: [{ provider: 'generic', url, useMultipleRangeRequest: false }],
      mac: { target: [{ target: 'dmg', arch }] },
      compression: 'store',
    },
  })
}

/** Processes of the installed app, leaving out its helpers, any server an agent started, and the ones in `others`. */
function running(others: number[] = []): number[] {
  const list =
    process.platform === 'win32'
      ? execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='Packetfall.exe'" | % { "$($_.ProcessId) $($_.CommandLine)" }`])
      : execFileSync('ps', ['-ww', '-eo', 'pid=,args='])
  return String(list)
    .split('\n')
    .filter((line) => (process.platform === 'win32' || /^\s*\d+ \S*\/packetfall( |$)/.test(line)) && !/--type=|mcp\.js|^\s*$/.test(line))
    .map((line) => parseInt(line, 10))
    .filter((id) => !others.includes(id))
}

/** Wait up to two minutes for something to be true. */
async function until(ready: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 120_000; !ready(); await wait(500)) assert.ok(Date.now() < end, `gave up waiting until ${what}`)
}

/** Start the server exactly as an agent would, from the settings the app wrote, and ask it for the labs. */
async function startAgent(home: string) {
  const { command, args, env } = JSON.parse(readFileSync(join(home, 'Claude', 'claude_desktop_config.json'), 'utf8')).mcpServers.packetfall
  const agent = new Client({ name: 'test', version: '1' })
  await agent.connect(new StdioClientTransport({ command, args, env, stderr: 'ignore' }))
  const { content } = await agent.callTool({ name: 'list_labs', arguments: {} })
  return { agent, labs: (content as [{ text: string }])[0].text }
}

let built: Promise<void> | undefined
for (const kind of kinds) {
  test(`an older version becomes the new one, and keeps your tickets and your agent (${kind})`, async () => {
    await (built ??= buildOld())
    // On your own computer, these are yours.
    const before = running()
    let program = install(kind, OLD)
    const home = mkdtempSync(join(work, 'home-'))
    if (kind === 'deb') {
      // Nobody is here to type a password, so stand in for the window that asks for it.
      writeFileSync(join(home, 'pkexec'), '#!/bin/sh\nshift\nexec sudo "$@"\n', { mode: 0o755 })
      process.env['PATH'] = [home, process.env['PATH']].join(delimiter)
    }

    const old = await launch({ program, home })
    const press = (name: string) => old.page.getByRole('button', { name, exact: true }).click()
    await old.page.getByText(`Version ${OLD}`).waitFor()
    await old.page.getByRole('button', { name: /^Tier 1/ }).click()
    await press('All tickets')
    await press('Connect Claude app')
    await old.page.locator('.agents .connected').waitFor()
    const [lab] = old.store.list()
    // It stays connected through the update, because agents don't know one is coming.
    const { agent, labs } = await startAgent(home)
    assert.match(labs, new RegExp(lab!.id))

    await press('Check for updates')
    await old.page.getByText(`Version ${NEW} is out. You have ${OLD}.`).waitFor()
    if (kind === 'dmg') {
      // There is no certificate, so on a Mac the player swaps the app by hand.
      await old.app.evaluate(({ shell }) => void (shell.openExternal = async (url) => void ((globalThis as any).opened = url)))
      await press('Download')
      await old.page.waitForTimeout(100)
      assert.match(await old.app.evaluate(() => (globalThis as any).opened), /\/releases\/latest$/)
      await old.close()
      program = install(kind, NEW)
    } else {
      await press('Update')
      const restart = old.page.getByRole('button', { name: 'Restart to finish' })
      await restart.waitFor({ timeout: 120_000 })
      const main = old.app.process()
      await restart.click()
      // Not when its output closes: the folder an AppImage runs from holds on to that until the new version quits too.
      await until(() => main.exitCode !== null || main.signalCode !== null, 'the old version has quit')
      try {
        await until(() => running(before).length > 0, 'the new version has opened by itself')
        await wait(3000)
        assert.equal(running(before).length, 1, 'the new version stays open, once')
      } finally {
        // The rest of the test needs one it can control.
        for (const id of running(before)) process.kill(id)
      }
      await until(() => running(before).length === 0, 'the new version has quit')
    }
    await agent.close()

    const updated = await launch({ program, home })
    try {
      await updated.page.getByText(`Version ${NEW}`).waitFor()
      await updated.page.getByRole('button', { name: new RegExp(lab!.title) }).waitFor()
      await updated.page.locator('.agents .connected').waitFor()
      assert.deepEqual(updated.complaints, [])
      const again = await startAgent(home)
      assert.match(again.labs, new RegExp(lab!.id))
      await again.agent.close()
    } finally {
      await updated.close()
    }
  })

  test(`the installed app passes every app test (${kind})`, () => {
    const { NODE_TEST_CONTEXT: _, ...env } = process.env
    execFileSync(process.execPath, ['--test', join(APP, 'test', 'app.e2e.ts')], { env: { ...env, PACKETFALL_PROGRAM: install(kind, NEW) }, stdio: 'inherit' })
  })
}
