import type { AppUpdater } from 'electron-updater'
import type { Api, UpdateStatus } from '../shared/api.ts'

export type UpdateApi = Pick<Api, 'updateStatus' | 'checkForUpdates' | 'getUpdate' | 'installUpdate'>

export interface Setup {
  version: string
  /** Left out when the app runs from source. */
  updater?: Pick<AppUpdater, 'autoDownload' | 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall'> & {
    on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown
  }
  /** Only the download page can help on this system. */
  manual: boolean
  openDownloads(): Promise<void>
  tell(status: UpdateStatus): void
}

/** Updates, one step at a time. Nothing is looked up or downloaded until the player asks. */
export function updateApi({ version, updater, manual, openDownloads, tell }: Setup): UpdateApi {
  let status: UpdateStatus = { version, state: 'unchecked' }
  const move = (to: Omit<UpdateStatus, 'version'>) => tell((status = { version, ...to }))

  if (updater) {
    updater.autoDownload = false
    updater.on('download-progress', ({ percent }) => {
      if (status.state === 'downloading') move({ ...status, percent: Math.floor(percent) })
    })
  }

  return {
    async updateStatus() {
      return status
    },
    async checkForUpdates() {
      if (!updater) return move({ state: 'source' })
      if (['checking', 'downloading', 'ready'].includes(status.state)) return
      move({ state: 'checking' })
      try {
        const found = await updater.checkForUpdates()
        // It gives nothing back when it didn't look, which isn't the same as being up to date.
        if (!found) throw new Error('The updater is switched off in this copy.')
        move(found.isUpdateAvailable ? { state: 'available', next: found.updateInfo.version, manual } : { state: 'current' })
      } catch (error) {
        console.error('Update check failed:', error)
        move({ state: 'unchecked' })
        throw new Error("Packetfall couldn't check for updates. Make sure you're online, then try again.")
      }
    },
    async getUpdate() {
      if (status.state !== 'available') return
      if (manual) return openDownloads()
      const found = status
      move({ state: 'downloading', next: found.next!, percent: 0 })
      try {
        await updater!.downloadUpdate()
        move({ state: 'ready', next: found.next! })
      } catch (error) {
        console.error('Update download failed:', error)
        move(found)
        throw new Error("The update didn't download properly, so nothing was installed. Try again in a moment.")
      }
    },
    async installUpdate() {
      if (status.state === 'ready') updater!.quitAndInstall()
    },
  }
}
