import { randomBytes, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, watch, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { checkGoals, createLab, describeFailures, headline, injectFault, TEMPLATES } from '@packetfall/engine'
import type { Lab, NetworkConfig, Tier } from '@packetfall/engine'

export type Positions = Record<string, { x: number; y: number }>

export interface Grade {
  solved: boolean
  passing: number
  total: number
  hintsUsed: number
  /** What still doesn't work, in plain words. */
  failing: string[]
  /** What was wrong. Only here once the lab is solved. */
  cause?: string
}

/** Ends the name of every file this process is in the middle of writing. */
const OURS = `.${process.pid}.tmp`

/** Swap a finished file into place. Windows refuses while another program is reading the old one, so try again. */
function replace(from: string, to: string): void {
  for (let tries = 1; ; tries++) {
    try {
      return renameSync(from, to)
    } catch (error) {
      if (tries === 50 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    }
  }
}

/**
 * One folder per lab. Each file has one writer, so the agent and the player never overwrite
 * each other:
 *   lab.json      the lab itself, written when it is made, broken or given a ticket
 *   network.json  the player's network as it is now. Breaking a lab resets it
 *   hints.json    how many hints have been given
 *   map.json      where the player dragged devices on the map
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

  /** Make a broken office network, for playing without an agent. */
  createRandom(tier?: Tier): Lab {
    const healthy = createLab({ id: 'new', title: '', spec: TEMPLATES['branch-office']!.spec })
    const broken = injectFault(healthy, { seed: randomInt(2 ** 32), ...(tier && { tier }) })
    const title = headline(broken)
    const lab = { ...broken, id: this.newId(title), title }
    this.save(lab)
    return lab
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

  /** Put the player back where the lab starts. */
  startOver(lab: Lab): void {
    this.saveNetwork(lab.id, lab.broken ?? lab.baseline)
  }

  /** Devices the player has moved on the map. The rest go wherever the app puts them. */
  positions(id: string): Positions {
    return this.#read<Positions>(id, 'map.json') ?? {}
  }

  savePositions(id: string, positions: Positions): void {
    this.#write(id, 'map.json', positions)
  }

  /** Test the player's saved network. Every client grades through here, so they always agree. */
  grade(lab: Lab): Grade {
    const results = checkGoals(this.network(lab), lab.goals)
    const passing = results.filter((r) => r.ok).length
    const solved = passing === results.length
    return {
      solved,
      passing,
      total: results.length,
      hintsUsed: this.hintsUsed(lab.id),
      failing: describeFailures(results, lab.baseline),
      ...(solved && lab.fault && { cause: lab.fault.cause }),
    }
  }

  status(lab: Lab): 'healthy' | 'broken' | 'solved' {
    return !lab.fault ? 'healthy' : this.grade(lab).solved ? 'solved' : 'broken'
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

  /**
   * Calls back just after another program changes a lab, such as the agent's MCP server. Returns a way to stop.
   * Every write begins as a temporary file in `root`, so watching that one folder catches all of them.
   */
  watch(onChange: () => void): () => void {
    mkdirSync(this.root, { recursive: true })
    let soon: NodeJS.Timeout | undefined
    const watcher = watch(this.root, (_event, name) => {
      // Some systems can leave the name out. Then it might be anyone, so say so.
      if (name && (!name.endsWith('.tmp') || name.endsWith(OURS))) return
      clearTimeout(soon)
      soon = setTimeout(onChange, 50)
    })
    // Happens if the folder is deleted. There is nothing left to watch, and nothing to crash over.
    watcher.on('error', () => watcher.close())
    return () => {
      clearTimeout(soon)
      watcher.close()
    }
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
    // Write elsewhere and swap, so a reader never sees half a file. See watch() for why it goes in the root.
    const temporary = join(this.root, `${id}.${file}${OURS}`)
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`)
    replace(temporary, path)
  }
}
