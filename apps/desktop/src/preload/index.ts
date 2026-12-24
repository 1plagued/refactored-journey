import { contextBridge, ipcRenderer } from 'electron'
import { API_METHODS } from '../shared/api.ts'

contextBridge.exposeInMainWorld(
  'packetfall',
  Object.fromEntries(API_METHODS.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(name, ...args)])),
)
