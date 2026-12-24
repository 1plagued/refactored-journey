import type { Network } from '../network.ts'
import { GEAR, HOST, WORDS } from './commands.ts'
import type { Context, Mode } from './commands.ts'
import { complete, help, match } from './parse.ts'
import type { Command } from './parse.ts'

const PROMPTS: Record<Mode, string> = {
  user: '>',
  privileged: '#',
  config: '(config)#',
  interface: '(config-if)#',
  vlan: '(config-vlan)#',
}

/** One console window on one device. */
export class Session {
  #context: Context

  constructor(net: Network, deviceId: string) {
    this.#context = { net, device: net.device(deviceId), mode: 'user', closed: false }
  }

  get prompt(): string {
    const { device, mode } = this.#context
    return device.kind === 'host' ? 'C:\\> ' : `${device.hostname}${PROMPTS[mode]}`
  }

  get closed(): boolean {
    return this.#context.closed
  }

  /** Run a line and return what the device prints. A line ending in `?` asks for help. */
  exec(line: string): string {
    const c = this.#context
    if (line.trimEnd().endsWith('?')) {
      const { commands, rest } = this.#scope(line.trimEnd().slice(0, -1))
      return help(commands, rest, WORDS)
    }
    const { commands, rest, offset } = this.#scope(line)
    let result = match(commands, rest)
    // Global commands also work from inside interface and VLAN mode.
    if (result.kind === 'invalid' && (c.mode === 'interface' || c.mode === 'vlan')) {
      const global = match(this.#table('config'), rest)
      if (global.kind !== 'invalid') result = global
    }
    switch (result.kind) {
      case 'ok':
        return result.command.run(c, result.args) || ''
      case 'empty':
        return ''
      case 'ambiguous':
        return `% Ambiguous command:  "${line.trim()}"`
      case 'incomplete':
        return '% Incomplete command.'
      case 'invalid':
        return `${' '.repeat(this.prompt.length + offset + result.column)}^\n% Invalid input detected at '^' marker.`
    }
  }

  /** Words that could finish the line, for the Tab key. */
  complete(line: string): string[] {
    const { commands, rest } = this.#scope(line)
    return complete(commands, rest)
  }

  #table(mode: Mode): Command<Context>[] {
    const { kind } = this.#context.device
    return kind === 'host' ? HOST : GEAR[kind][mode]
  }

  /** `do` runs a privileged command without leaving configuration mode. */
  #scope(line: string): { commands: Command<Context>[]; rest: string; offset: number } {
    const { mode } = this.#context
    const prefix = /^\s*do\s+/i.exec(line)?.[0]
    if (prefix && PROMPTS[mode].startsWith('(')) {
      const commands = this.#table('privileged').filter((c) => !/^(configure|disable|exit)/.test(c.pattern))
      return { commands, rest: line.slice(prefix.length), offset: prefix.length }
    }
    return { commands: this.#table(mode), rest: line, offset: 0 }
  }
}
