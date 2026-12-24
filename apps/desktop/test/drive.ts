import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright-core'
import type { ElectronApplication, Page } from 'playwright-core'
import { LabStore } from '@packetfall/store'

export interface Driver {
  app: ElectronApplication
  page: Page
  store: LabStore
  /** Problems the page reported: errors, warnings and blocked files. */
  complaints: string[]
  /** Click a device on the map, type into its console and return everything on that screen. */
  type(device: string, ...lines: string[]): Promise<string>
  close(): Promise<void>
}

/** Start the built app in a hidden window, with its own empty lab folder. */
export async function launch(): Promise<Driver> {
  const home = mkdtempSync(join(tmpdir(), 'packetfall-app-'))
  const app = await _electron.launch({
    args: [
      fileURLToPath(new URL('..', import.meta.url)),
      `--user-data-dir=${join(home, 'profile')}`,
      // GitHub's Linux machines don't allow the sandbox helper. Everywhere else it stays on.
      ...(process.platform === 'linux' && process.env['CI'] ? ['--no-sandbox'] : []),
    ],
    env: { ...(process.env as Record<string, string>), PACKETFALL_HOME: home, PACKETFALL_HIDDEN: '1' },
  })
  const page = await app.firstWindow()
  const complaints: string[] = []
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && complaints.push(m.text()))
  page.on('pageerror', (error) => complaints.push(String(error)))
  await page.getByRole('heading', { name: 'New ticket' }).waitFor()
  return {
    app,
    page,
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
      rmSync(home, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}
