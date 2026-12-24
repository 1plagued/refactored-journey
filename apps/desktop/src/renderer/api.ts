import type { Bridge } from '../shared/api.ts'

declare global {
  interface Window {
    packetfall: Bridge
  }
}

export const api = window.packetfall

/** Electron wraps errors from the main process. People only need the last part. */
export function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
}
