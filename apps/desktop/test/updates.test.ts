import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { UpdateStatus } from '../src/shared/api.ts'
import { updateApi } from '../src/main/updates.ts'
import type { Setup } from '../src/main/updates.ts'

/** A pretend updater that finds `next` and can be told to fail. */
function setup(next: string | undefined, more: Partial<Setup> = {}) {
  const seen: UpdateStatus[] = []
  const did: string[] = []
  const fail = { check: false, download: false }
  let progress = (_: { percent: number }) => {}
  const updater = {
    autoDownload: true,
    on: (_event: 'download-progress', listener: typeof progress) => (progress = listener),
    async checkForUpdates() {
      did.push('check')
      if (fail.check) throw new Error('404 and a page of HTML')
      return { isUpdateAvailable: next !== undefined, updateInfo: { version: next ?? '1.0.0' } } as never
    },
    async downloadUpdate() {
      did.push('download')
      progress({ percent: 41.7 })
      if (fail.download) throw new Error('sha512 mismatch')
      return []
    },
    quitAndInstall: () => void did.push('install'),
  }
  const api = updateApi({
    version: '1.0.0',
    updater,
    manual: false,
    openDownloads: async () => void did.push('open page'),
    tell: (status) => void seen.push(status),
    ...more,
  })
  return { api, seen, did, fail, updater }
}

test('nothing is looked up or downloaded until the player asks', async () => {
  const { api, did, updater } = setup('2.0.0')
  assert.deepEqual(await api.updateStatus(), { version: '1.0.0', state: 'unchecked' })
  assert.equal(updater.autoDownload, false)
  await api.checkForUpdates()
  assert.deepEqual(did, ['check'])
})

test('an update is found, downloaded and installed, one press each', async () => {
  const { api, seen, did } = setup('2.0.0')
  await api.installUpdate()
  await api.getUpdate()
  assert.deepEqual(did, [], 'there is nothing to install yet')
  await api.checkForUpdates()
  await api.getUpdate()
  await api.installUpdate()
  assert.deepEqual(seen.map((s) => [s.state, s.next, s.percent]), [
    ['checking', undefined, undefined],
    ['available', '2.0.0', undefined],
    ['downloading', '2.0.0', 0],
    ['downloading', '2.0.0', 41],
    ['ready', '2.0.0', undefined],
  ])
  assert.deepEqual(did, ['check', 'download', 'install'])
})

test('the newest version says so', async () => {
  const { api } = setup(undefined)
  await api.checkForUpdates()
  assert.equal((await api.updateStatus()).state, 'current')
})

test('where updates are done by hand, the download page opens instead', async () => {
  const { api, did } = setup('2.0.0', { manual: true })
  await api.checkForUpdates()
  await api.getUpdate()
  assert.deepEqual(did, ['check', 'open page'])
  assert.equal((await api.updateStatus()).state, 'available')
})

test('a failure is explained in plain words, and can be tried again', async () => {
  const { api, fail } = setup('2.0.0')
  fail.check = true
  await assert.rejects(api.checkForUpdates(), /couldn't check for updates/)
  assert.equal((await api.updateStatus()).state, 'unchecked')
  fail.check = false
  await api.checkForUpdates()
  fail.download = true
  await assert.rejects(api.getUpdate(), /didn't download/)
  assert.equal((await api.updateStatus()).state, 'available')
  fail.download = false
  await api.getUpdate()
  assert.equal((await api.updateStatus()).state, 'ready')
})

test("a copy that can't look for updates never claims to be the newest", async () => {
  const { api, updater } = setup(undefined)
  updater.checkForUpdates = async () => null as never
  await assert.rejects(api.checkForUpdates(), /couldn't check for updates/)
  assert.equal((await api.updateStatus()).state, 'unchecked')
})

test('a copy that runs from source points to git instead', async () => {
  const seen: UpdateStatus[] = []
  const api = updateApi({ version: '1.0.0', manual: false, openDownloads: async () => {}, tell: (status) => void seen.push(status) })
  await api.checkForUpdates()
  await api.getUpdate()
  await api.installUpdate()
  assert.deepEqual(seen, [{ version: '1.0.0', state: 'source' }])
})
