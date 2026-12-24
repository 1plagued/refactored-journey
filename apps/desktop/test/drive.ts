import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import type { ElectronApplication, Page } from 'playwright-core'
import { LabStore } from '@packetfall/store'

export interface Driver {
  app: ElectronApplication
  page: Page
  store: LabStore
  /** Stands in for the home and settings folders, so no test can touch your real agents. */
  home: string
  /** Problems the page reported: errors, warnings and blocked files. */
  complaints: string[]
  /** Click a device on the map, type into its console and return everything on that screen. */
  type(device: string, ...lines: string[]): Promise<string>
  close(): Promise<void>
}

/** Where the built app is. It can't end in a slash: on Windows that would escape the quote Playwright puts after it. */
export const APP = resolve(import.meta.dirname, '..')

/** Set when the tests should drive an installed app. See installers.e2e.ts. */
export const INSTALLED = process.env['PACKETFALL_PROGRAM']

export interface Options {
  /** Where the built app is. */
  folder?: string
  /** An installed app to start in its place. */
  program?: string | undefined
  /** Keep using this home folder, and leave it there at the end. */
  home?: string
}

/** Start the app in a hidden window, with its own empty lab folder and a computer that has only the Claude app. */
export async function launch({ folder = APP, program = INSTALLED, home: kept }: Options = {}): Promise<Driver> {
  const linuxRunner = process.platform === 'linux' && Boolean(process.env['CI'])
  const home = kept ?? mkdtempSync(join(tmpdir(), 'packetfall-app-'))
  const app = await _electron.launch({
    ...(program && { executablePath: program }),
    args: [
      ...(program ? [] : [folder]),
      // Linux finds it through XDG_CONFIG_HOME, which an app that restarts itself keeps. It would lose this flag.
      ...(process.platform === 'linux' ? [] : [`--user-data-dir=${join(home, 'profile')}`]),
      // GitHub's Linux machines don't allow the sandbox helper. An installed app has to cope with that by itself.
      ...(linuxRunner && !program ? ['--no-sandbox'] : []),
    ],
    // Hidden windows seem to draw about once a second on those machines, and nobody is there to be disturbed.
    env: {
      ...(process.env as Record<string, string>),
      PACKETFALL_HOME: home,
      PACKETFALL_HIDDEN: linuxRunner ? '' : '1',
      CLAUDE_CONFIG_DIR: home,
      XDG_CONFIG_HOME: join(home, 'profile'),
    },
  })
  mkdirSync(join(home, 'Claude'), { recursive: true })
  await app.evaluate(({ app }, folder) => (app.setPath('home', folder), app.setPath('appData', folder)), home)
  const page = await app.firstWindow()
  const complaints: string[] = []
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && complaints.push(m.text()))
  page.on('pageerror', (error) => complaints.push(String(error)))
  // It may have looked for agents before the folders were swapped.
  await page.reload()
  await page.getByRole('heading', { name: 'New ticket' }).waitFor()
  return {
    app,
    page,
    home,
    store: new LabStore(join(home, 'labs')),
    complaints,
    async type(device, ...lines) {
      await page.locator(`.react-flow__node[data-id="${device}"]`).click()
      const screen = page.getByRole('tabpanel', { name: device })
      await screen.locator('.xterm-rows').filter({ hasText: device }).waitFor()
      for (const line of lines) await page.keyboard.type(`${line}\n`)
      await page.waitForTimeout(100)
      return (await screen.locator('.xterm-rows > div').allTextContents()).map((row) => row.replace(/\u00a0/g, ' ').trimEnd()).join('\n')
    },
    async close() {
      await app.close()
      if (!kept) rmSync(home, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}
