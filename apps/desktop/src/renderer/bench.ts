import { Network, Session } from '@packetfall/engine'
import type { Capture } from '@packetfall/engine'
import type { OpenLab } from '../shared/api.ts'
import { api } from './api.ts'
import { LineEditor } from './line-editor.ts'
import type { Device } from './line-editor.ts'

/** A console port. Typing exit logs you out, and the port is ready for the next login. */
class ConsolePort implements Device {
  #net: Network
  #id: string
  #session: Session

  constructor(net: Network, id: string) {
    this.#net = net
    this.#id = id
    this.#session = new Session(net, id)
  }

  get prompt(): string {
    return this.#session.prompt
  }

  exec(line: string): string {
    const output = this.#session.exec(line)
    if (!this.#session.closed) return output
    this.#session = new Session(this.#net, this.#id)
    return `\n${this.#id} console is ready.\n`
  }

  complete(line: string): string[] {
    return this.#session.complete(line)
  }
}

/** The running network behind an open lab. Changes are saved as they are made. */
export class Bench {
  #id: string
  #net: Network
  #consoles = new Map<string, LineEditor>()
  #saved: string
  #saving: Promise<void> = Promise.resolve()

  constructor(lab: OpenLab) {
    this.#id = lab.id
    this.#net = new Network(structuredClone(lab.network))
    this.#saved = JSON.stringify(this.#net.config)
  }

  console(device: string): LineEditor {
    let editor = this.#consoles.get(device)
    if (!editor) this.#consoles.set(device, (editor = new LineEditor(new ConsolePort(this.#net, device))))
    return editor
  }

  /** Send keystrokes to a console. Returns what to print, and any packets they caused. */
  type(device: string, keys: string): { output: string; captures: Capture[] } {
    this.#net.captures = []
    const output = this.console(device).feed(keys)
    const now = JSON.stringify(this.#net.config)
    if (now !== this.#saved) {
      this.#saved = now
      const network = structuredClone(this.#net.config)
      // One at a time, so an older save can never land on top of a newer one.
      this.#saving = this.#saving.catch(() => {}).then(() => api.saveNetwork(this.#id, network))
    }
    return { output, captures: this.#net.captures }
  }

  /** Resolves once everything typed so far is on disk, or fails if it could not be saved. */
  saved(): Promise<void> {
    return this.#saving
  }
}
