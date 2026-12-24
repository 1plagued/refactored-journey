import { contextBridge, ipcRenderer } from 'electron'
import { API_METHODS, LABS_CHANGED } from '../shared/api.ts'

contextBridge.exposeInMainWorld('packetfall', {
  ...Object.fromEntries(API_METHODS.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(name, ...args)])),
  onLabsChanged(listener: () => void) {
    // The page gets a plain call, never Electron's event.
    const tell = () => listener()
    ipcRenderer.on(LABS_CHANGED, tell)
    return () => void ipcRenderer.off(LABS_CHANGED, tell)
  },
})
