import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createLab, injectFault, TEMPLATES } from '@packetfall/engine'
import { APP, INSTALLED, launch } from './drive.ts'
import type { Driver } from './drive.ts'

let d: Driver
before(async () => void (d = await launch()))
after(() => d.close())

const button = (name: string | RegExp) => d.page.getByRole('button', { name })
const node = (id: string) => d.page.locator(`.react-flow__node[data-id="${id}"]`)
/** Wait until the map has finished fitting itself to the window, however slowly this machine draws. */
const settled = (id: string) =>
  node(id).evaluate(async (device) => {
    let last = ''
    for (let still = 0; still < 5; ) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      const { x, y, width } = device.getBoundingClientRect()
      const now = `${x} ${y} ${width}`
      still = now === last ? still + 1 : 0
      last = now
    }
  })
const backToList = async () => {
  await button('All tickets').click()
  await d.page.getByRole('heading', { name: 'New ticket' }).waitFor()
}

test('a player makes a ticket, fixes it in the console and gets it graded', async () => {
  await button(/^Tier 2/).click()
  await node('SW1').waitFor()
  const lab = d.store.list()[0]!
  assert.equal(lab.fault!.tier, 2)

  await button('Check my fix').click()
  await d.page.getByText('Not yet').waitFor()

  const { device, fix, cause } = lab.fault!
  const isHost = lab.baseline.devices.find((x) => x.id === device)!.kind === 'host'
  await d.type(device, ...(isHost ? fix : ['enable', 'configure terminal', ...fix, 'end']))
  await button('Check my fix').click()
  await d.page.getByText(cause).waitFor()
  // The agent grades the same files, so it has to agree.
  assert.equal(d.store.grade(lab).solved, true)

  await backToList()
  await d.page.getByText('Fixed').waitFor()
})

test('a lab the agent makes shows up, and its answer never reaches the window', async () => {
  const healthy = createLab({ id: 'from-agent', title: 'Karen cannot print', spec: TEMPLATES['branch-office']!.spec })
  const lab = { ...injectFault(healthy, { type: 'missing-route', seed: 1 }), ticket: 'The printer is broken again.' }
  d.store.save(lab)
  await button(/Karen cannot print/).click()
  await d.page.getByText('The printer is broken again.').waitFor()

  const opened: string = await d.page.evaluate(async () => JSON.stringify(await (window as any).packetfall.openLab('from-agent')))
  for (const secret of [lab.fault!.cause, lab.fault!.type, ...lab.fault!.hints]) assert.equal(opened.includes(secret), false)

  await button('Give me a hint').click()
  await d.page.getByText(lab.fault!.hints[0]).waitFor()
  await button('Another hint').waitFor()
  await backToList()
})

test('the console answers ? at once, and Tab finishes words', async () => {
  await button(/Karen cannot print/).click()
  await d.type('SW1')
  await d.page.keyboard.type('sh')
  await d.page.keyboard.press('Tab')
  await d.page.keyboard.type('?')
  const text = await d.type('SW1')
  assert.match(text, /SW1>show \?/)
  assert.match(text, /^ {2}vlan/m)
  assert.match(text, /SW1>show$/m)
  await backToList()
})

test('changes are kept when you leave, and starting over undoes them', async () => {
  await button(/Karen cannot print/).click()
  await d.type('SW2', 'enable', 'configure terminal', 'hostname RENAMED')
  await backToList()
  await button(/Karen cannot print/).click()
  await node('SW2').click()
  await d.page.locator('.xterm-rows').getByText('RENAMED>').waitFor()

  await button('Start over').click()
  await d.page.getByText('Undo every change').waitFor()
  await button('Start over').click()
  await d.page.getByText('Pick a device on the map').waitFor()
  assert.match(await d.type('SW2'), /^SW2>/m)
  await backToList()
})

test('a ping plays back on the map', async () => {
  await button(/Karen cannot print/).click()
  await d.type('ACCT-PC1', 'ping 192.168.10.12')
  await d.page.locator('.playback').getByText('ACCT-PC1 to 192.168.10.12').waitFor()
  await button('Replay').click()
  await d.page.locator('.packet.ping').first().waitFor()
  await d.page.locator('.packet.reply').first().waitFor()
  await backToList()
})

test('devices stay where you drag them, until you tidy the map', async () => {
  const where = async () => node('SW2').evaluate((e) => (e as unknown as { style: { transform: string } }).style.transform)
  await button(/Karen cannot print/).click()
  await settled('SW2')
  const planned = await where()
  assert.equal(await button('Tidy up the map').count(), 0)

  const box = (await node('SW2').boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await d.page.mouse.move(x, y)
  await d.page.mouse.down()
  await d.page.mouse.move(x + 60, y - 30, { steps: 6 })
  await d.page.mouse.up()
  await button('Tidy up the map').waitFor()
  assert.notEqual(await where(), planned)
  // Dragging is not clicking, so no console should have opened.
  await d.page.getByText('Pick a device on the map').waitFor()

  await backToList()
  await button(/Karen cannot print/).click()
  await button('Tidy up the map').waitFor()
  const saved = d.store.positions('from-agent')['SW2']!
  assert.equal(await where(), `translate(${saved.x}px, ${saved.y}px)`)

  await button('Tidy up the map').click()
  await button('Tidy up the map').waitFor({ state: 'detached' })
  assert.equal(await where(), planned)
  await backToList()
  assert.deepEqual(d.store.positions('from-agent'), {})
})

test('a device opens from the keyboard', async () => {
  await button(/Karen cannot print/).click()
  await node('R1').focus()
  await d.page.keyboard.press('Enter')
  await d.page.getByRole('tabpanel', { name: 'R1' }).getByText('R1>').waitFor()
  await backToList()
})

test('one click connects an agent, and its tickets and hints show up as it works', async () => {
  await button('Connect Claude app').click()
  await d.page.getByText('Quit Claude and open it again').waitFor()

  // Start the server exactly as the agent would, from the settings the button wrote.
  const { command, args, env } = JSON.parse(readFileSync(join(d.home, 'Claude', 'claude_desktop_config.json'), 'utf8')).mcpServers.packetfall
  const agent = new Client({ name: 'test', version: '1' })
  await agent.connect(new StdioClientTransport({ command, args, env, stderr: 'ignore' }))
  const call = async (name: string, input: Record<string, unknown>) => {
    const { content, isError } = await agent.callTool({ name, arguments: input })
    const [{ text }] = content as [{ text: string }]
    assert.ok(!isError, text)
    return JSON.parse(text)
  }
  try {
    // On the list, a new ticket appears and is marked.
    const { labId } = await call('create_topology', { title: 'Payroll is down', template: 'branch-office' })
    await button(/Not broken yet.*Payroll is down/).click()
    await d.page.getByText('Nothing is broken here').waitFor()

    // Breaking the network somebody is looking at swaps it for the broken one.
    await call('inject_fault', { labId, seed: 4 })
    await button('Give me a hint').waitFor()
    await call('write_ticket', { labId, ticket: 'Nobody gets paid until this works.' })
    await d.page.getByText('Nobody gets paid until this works.').waitFor()
    const { hint } = await call('give_hint', { labId })
    await d.page.locator('.hints').getByText(hint).waitFor()

    // Over an open ticket, a new one is announced and doesn't take over the screen.
    const second = await call('create_topology', { title: 'Phones are dead', template: 'branch-office' })
    await call('inject_fault', { labId: second.labId, seed: 5 })
    await d.page.getByText('New ticket: Phones are dead').waitFor()
    await d.page.getByRole('heading', { name: 'Payroll is down' }).waitFor()
    await button('Later').click()
    await backToList()
    await button(/Phones are dead.*New/).click()
    await d.page.getByRole('heading', { name: 'Phones are dead' }).waitFor()

    const third = await call('create_topology', { title: 'Wifi is haunted', template: 'branch-office' })
    await call('inject_fault', { labId: third.labId, seed: 6 })
    await button('Open it').click()
    await d.page.getByRole('heading', { name: 'Wifi is haunted' }).waitFor()
    await backToList()
    assert.equal(await d.page.locator('.new').count(), 0)
  } finally {
    await agent.close()
  }
})

test('if an agent loses its connection, the button to connect it comes back', async () => {
  await d.page.locator('.agents .connected').waitFor()
  writeFileSync(join(d.home, 'Claude', 'claude_desktop_config.json'), '{}')
  await d.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await button('Connect Claude app').waitFor()
})

test('the page is walled off from the computer and the internet', async () => {
  const reach = await d.page.evaluate(async () => ({
    node: typeof (globalThis as any).require + typeof (globalThis as any).process,
    web: await fetch('https://example.com').then(() => 'reached', () => 'blocked'),
    popup: window.open('https://example.com') === null,
    badPlace: await (window as any).packetfall.savePositions('from-agent', { NOPE: { x: 0, y: 0 } }).catch((e: Error) => e.message),
    badAgent: await (window as any).packetfall.connectAgent('../evil').catch((e: Error) => e.message),
    badId: await (window as any).packetfall.openLab('../../secrets').catch((e: Error) => e.message),
  }))
  assert.equal(reach.node, 'undefinedundefined')
  assert.equal(reach.web, 'blocked')
  assert.equal(reach.popup, true)
  assert.match(reach.badId, /not a lab id/)
  assert.match(reach.badAgent, /can't set up/)
  assert.match(reach.badPlace, /no device called NOPE/)
  assert.equal(d.app.windows().length, 1)
})

const fromSource = { skip: INSTALLED ? 'only for a copy that runs from source' : false }

/** Run a second copy of the app from another folder, with any extra files it should find there. */
async function withCopy(name: string, files: Record<string, string>, work: (copy: Driver) => Promise<void>) {
  const parent = mkdtempSync(join(tmpdir(), 'packetfall-copy-'))
  const folder = join(parent, name)
  for (const part of ['out', 'package.json']) cpSync(join(APP, part), join(folder, part), { recursive: true })
  for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, file), text)
  const copy = await launch({ folder })
  try {
    await work(copy)
    assert.deepEqual(copy.complaints, [])
  } finally {
    await copy.close()
    rmSync(parent, { recursive: true, force: true, maxRetries: 5 })
  }
}

test('the app works from a folder with an unusual name', fromSource, () =>
  withCopy('My ~ [games] #1', {}, async ({ page }) => {
    await page.getByRole('button', { name: /^Tier 1/ }).click()
    await page.locator('.react-flow__node[data-id="SW1"]').waitFor()
  }))

test('a copy that runs from source says how to update', fromSource, async () => {
  await button('Check for updates').click()
  await d.page.getByText('running from source').waitFor()
})

test('checking for updates finds a newer release', fromSource, async () => {
  const { version } = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8'))
  let released: string | undefined
  const server = createServer((request, response) => {
    if (!released || !request.url!.includes('latest')) return void response.writeHead(404).end('<h1>Not here</h1>')
    const file = `Packetfall-${released}.zip`
    response.end(`version: ${released}\nfiles:\n  - url: ${file}\n    sha512: AAAA\n    size: 1\npath: ${file}\nsha512: AAAA\n`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const feed = `provider: generic\nurl: http://127.0.0.1:${(server.address() as AddressInfo).port}\nupdaterCacheDirName: packetfall-practice\n`
  try {
    await withCopy('copy', { 'dev-app-update.yml': feed }, async ({ app, page }) => {
      const check = page.getByRole('button', { name: 'Check for updates' })
      await check.click()
      await page.getByText("couldn't check for updates").waitFor()

      released = version
      await check.click()
      await page.getByText(`Version ${version} is the newest.`).waitFor()

      released = '99.0.0'
      await check.click()
      await page.getByText(`Version 99.0.0 is out. You have ${version}.`).waitFor()
      // Going any further would run a real installer, so only macOS, which opens a page instead, does.
      if (process.platform !== 'darwin') return void (await page.getByRole('button', { name: 'Update', exact: true }).waitFor())
      await app.evaluate(({ shell }) => {
        shell.openExternal = async (url) => void ((globalThis as any).opened = url)
      })
      await page.getByRole('button', { name: 'Download' }).click()
      await page.waitForTimeout(100)
      assert.match(await app.evaluate(() => (globalThis as any).opened), /^https:\/\/github\.com\/.*\/releases\/latest$/)
    })
  } finally {
    server.close()
    server.closeAllConnections()
  }
})

test('nothing went wrong in the page along the way', () => {
  // The test above asks for a blocked address on purpose.
  assert.deepEqual(d.complaints.filter((text) => !text.includes('example.com')), [])
})
