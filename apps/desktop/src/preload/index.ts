import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { API_METHODS, LABS_CHANGED, UPDATE_STATUS } from '../shared/api.ts'

/** The page gets the message, never Electron's event. */
const listenTo = (channel: string) => (listener: (message: unknown) => void) => {
  const tell = (_event: IpcRendererEvent, message: unknown) => listener(message)
  ipcRenderer.on(channel, tell)
  return () => void ipcRenderer.off(channel, tell)
}

contextBridge.exposeInMainWorld('packetfall', {
  ...Object.fromEntries(API_METHODS.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(name, ...args)])),
  onLabsChanged: listenTo(LABS_CHANGED),
  onUpdateStatus: listenTo(UPDATE_STATUS),
})
