import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Lab, NetworkConfig } from '@packetfall/engine'

/**
 * One folder per lab. Each file has one writer, so the agent and the player never overwrite
 * each other:
 *   lab.json      the lab itself, written when it is made, broken or given a ticket
 *   network.json  the player's network as it is now
 *   hints.json    how many hints have been given
 */
export class LabStore {
  root: string

  constructor(root = join(process.env['PACKETFALL_HOME'] || join(homedir(), '.packetfall'), 'labs')) {
    this.root = root
  }

  newId(base: string): string {
    const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'lab'
    return `${slug}-${randomBytes(3).toString('hex')}`
  }

  save(lab: Lab): void {
    mkdirSync(this.#folder(lab.id), { recursive: true })
    this.#write(lab.id, 'lab.json', lab)
  }

  load(id: string): Lab {
    const lab = this.#read<Lab>(id, 'lab.json')
    if (!lab) throw new Error(`There is no lab called ${id}.`)
    if (lab.version !== 1) throw new Error(`${id} was made by a newer version of Packetfall.`)
    return lab
  }

  /** Newest first. */
  list(): Lab[] {
    if (!existsSync(this.root)) return []
    return readdirSync(this.root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(this.root, entry.name, 'lab.json')))
      .map((entry) => ({ lab: this.load(entry.name), order: this.#created(entry.name) }))
      .sort((x, y) => y.order - x.order)
      .map(({ lab }) => lab)
  }

  /** The player's network, or the lab's starting point if they have not touched it. */
  network(lab: Lab): NetworkConfig {
    return this.#read<NetworkConfig>(lab.id, 'network.json') ?? structuredClone(lab.broken ?? lab.baseline)
  }

  saveNetwork(id: string, config: NetworkConfig): void {
    this.#write(id, 'network.json', config)
  }

  hintsUsed(id: string): number {
    return this.#read<{ used: number }>(id, 'hints.json')?.used ?? 0
  }

  /** The next hint, or the last one again once they run out. */
  nextHint(lab: Lab): { hint: string; number: number; of: number } {
    if (!lab.fault) throw new Error(`${lab.id} isn't broken yet, so there is nothing to hint at.`)
    const { hints } = lab.fault
    const number = Math.min(this.hintsUsed(lab.id) + 1, hints.length)
    this.#write(lab.id, 'hints.json', { used: number })
    return { hint: hints[number - 1]!, number, of: hints.length }
  }

  #folder(id: string): string {
    // Ids come from tool calls and the command line, so never let one walk out of the folder.
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`"${id}" is not a lab id.`)
    return join(this.root, id)
  }

  #created(id: string): number {
    return this.#read<{ at: number }>(id, 'created.json')?.at ?? 0
  }

  #read<T>(id: string, file: string): T | undefined {
    const path = join(this.#folder(id), file)
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : undefined
  }

  #write(id: string, file: string, value: unknown): void {
    const path = join(this.#folder(id), file)
    const created = join(this.#folder(id), 'created.json')
    if (!existsSync(created)) writeFileSync(created, JSON.stringify({ at: Date.now() }))
    // Write beside it and swap, so a reader never sees half a file.
    const temporary = `${path}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`)
    renameSync(temporary, path)
  }
}
