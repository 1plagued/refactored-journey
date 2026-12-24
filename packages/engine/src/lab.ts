import { Session } from './cli/session.ts'
import { FAULT_TIERS, FAULT_TYPES, findFaults } from './faults.ts'
import type { Candidate, Fault, FaultType, Tier } from './faults.ts'
import { buildNetwork, getDevice } from './model.ts'
import type { NetworkConfig, NetworkSpec } from './model.ts'
import { Network } from './network.ts'
import { seeded, shuffle } from './random.ts'

/** Two hosts and whether they should be able to talk. The address is fixed when the lab is made. */
export interface Goal {
  from: string
  to: string
  ip: string
  expect: 'reach' | 'blocked'
}

export interface GoalResult extends Goal {
  ok: boolean
}

/** Everything about a lab except the player's progress. Plain data, so it can be saved or shared. */
export interface Lab {
  version: 1
  id: string
  title: string
  ticket: string
  baseline: NetworkConfig
  goals: Goal[]
  broken?: NetworkConfig
  fault?: Fault
}

export interface FaultRequest {
  type?: FaultType
  tier?: Tier
  device?: string
  seed: number
}

export class LabError extends Error {
  name = 'LabError'
}

export function checkGoals(config: NetworkConfig, goals: Goal[]): GoalResult[] {
  const net = new Network(config)
  // Each router on the path can lose one ping to ARP, once per direction.
  const tries = 2 + 2 * config.devices.filter((d) => d.kind === 'router').length
  return goals.map((goal) => {
    let reached = false
    for (let i = 0; i < tries && !reached; i++) reached = net.probe(goal.from, goal.ip).status === 'reply'
    return { ...goal, ok: reached === (goal.expect === 'reach') }
  })
}

/**
 * Failed checks in plain words, one sentence for each machine that is worst off. Addresses come
 * from `network`, which should be the healthy one if the player may have changed them.
 */
export function describeFailures(results: GoalResult[], network: NetworkConfig): string[] {
  const sentences: string[] = []
  const named = (id: string) => `${id} (${getDevice(network, id).interfaces[0]!.ip})`
  for (const expect of ['reach', 'blocked'] as const) {
    let left = results.filter((g) => !g.ok && g.expect === expect)
    while (left.length) {
      const count = new Map<string, number>()
      for (const id of left.flatMap((g) => [g.from, g.to])) count.set(id, (count.get(id) ?? 0) + 1)
      const [worst] = [...count].reduce((a, b) => (b[1] > a[1] ? b : a))
      const others = left
        .filter((g) => g.from === worst || g.to === worst)
        .map((g) => named(g.from === worst ? g.to : g.from))
      const list = others.length > 1 ? `${others.slice(0, -1).join(', ')} or ${others.at(-1)}` : others[0]
      sentences.push(expect === 'reach' ? `${worst} can't reach ${list}.` : `${worst} should not be able to reach ${list}.`)
      left = left.filter((g) => g.from !== worst && g.to !== worst)
    }
  }
  return sentences
}

const failures = (config: NetworkConfig, goals: Goal[]): string[] =>
  describeFailures(checkGoals(config, goals), config)

/**
 * Start a lab from a healthy network. Every pair of hosts must be able to talk, apart from pairs
 * listed in `isolated`, which must not.
 */
export function createLab(options: {
  id: string
  title: string
  spec: NetworkSpec
  isolated?: [string, string][]
}): Lab {
  const baseline = buildNetwork(options.spec)
  const hosts = baseline.devices.filter((d) => d.kind === 'host' && d.interfaces[0]?.ip)
  const isolated = options.isolated ?? []
  for (const id of isolated.flat()) {
    if (!hosts.some((h) => h.id === id)) throw new LabError(`"isolated" names ${id}, which is not a host with an address.`)
  }
  const goals = hosts.flatMap((from, i) =>
    hosts.slice(i + 1).map((to): Goal => {
      const apart = isolated.some(([a, b]) => (a === from.id && b === to.id) || (a === to.id && b === from.id))
      return { from: from.id, to: to.id, ip: to.interfaces[0]!.ip!, expect: apart ? 'blocked' : 'reach' }
    }),
  )
  if (!goals.some((g) => g.expect === 'reach')) {
    throw new LabError('A lab needs at least two hosts that should be able to talk.')
  }
  const broken = failures(baseline, goals)
  if (broken.length) {
    throw new LabError(`This network doesn't work even before anything is broken:\n- ${broken.join('\n- ')}`)
  }
  return { version: 1, id: options.id, title: options.title, ticket: '', baseline, goals }
}

/** Type the fix into the same CLI the player uses, and return the repaired network. */
export function applyFix(broken: NetworkConfig, fault: Fault): NetworkConfig {
  const config = structuredClone(broken)
  const session = new Session(new Network(config), fault.device)
  const isHost = getDevice(config, fault.device).kind === 'host'
  for (const line of isHost ? fault.fix : ['enable', 'configure terminal', ...fault.fix, 'end']) {
    const output = session.exec(line)
    if (/% (Invalid|Incomplete|Ambiguous)/.test(output)) throw new LabError(`The CLI rejected "${line}":\n${output}`)
  }
  return config
}

/** Healthy, then broken, then fixable. Returns the reason if any of the three does not hold. */
export function proveLab(baseline: NetworkConfig, goals: Goal[], { broken, fault }: Candidate): string | undefined {
  if (failures(baseline, goals).length) return 'the network was already broken'
  if (!failures(broken, goals).length) return 'the fault has no visible effect'
  if (failures(applyFix(broken, fault), goals).length) return 'the fix does not bring everything back'
  return undefined
}

/** Break a healthy lab with a proven fault that fits the request. */
export function injectFault(lab: Lab, request: FaultRequest): Lab {
  if (lab.fault) throw new LabError(`${lab.id} is already broken. Make a new lab for another fault.`)
  const { type, tier, device, seed } = request
  if (device && !lab.baseline.devices.some((d) => d.id === device)) throw new LabError(`There is no device called ${device}.`)
  if (type && tier && FAULT_TIERS[type] !== tier) {
    throw new LabError(`${type} is a tier ${FAULT_TIERS[type]} fault, not tier ${tier}. Ask for one or the other.`)
  }
  const random = seeded(seed)
  const types = shuffle(FAULT_TYPES.filter((t) => (!type || t === type) && (!tier || FAULT_TIERS[t] === tier)), random)
  for (const kind of types) {
    const options = findFaults(lab.baseline, kind, random).filter((c) => !device || c.fault.device === device)
    const found = shuffle(options, random).find((c) => proveLab(lab.baseline, lab.goals, c) === undefined)
    if (found) {
      const broken: Lab = { ...lab, ...found }
      return { ...broken, ticket: lab.ticket || symptoms(broken).join('\n\n') }
    }
  }
  throw new LabError('No fault that fits the request would break this network in a way the player could see and fix.')
}

/** What users would complain about. Says nothing about the cause. */
export function symptoms(lab: Lab): string[] {
  return failures(lab.broken ?? lab.baseline, lab.goals)
}

/** A short title from the symptoms alone, for labs that nobody named. */
export function headline(lab: Lab): string {
  const failing = checkGoals(lab.broken ?? lab.baseline, lab.goals).filter((g) => !g.ok)
  const involved = (id: string, goals: Goal[]) => goals.filter((g) => g.from === id || g.to === id).length
  const cutOff = lab.baseline.devices.filter((d) => failing.length > 0 && involved(d.id, failing) === failing.length)
  // With a single failing pair both ends qualify, and it is not clear which one is at fault.
  if (cutOff.length !== 1) return failing.length ? "Several machines can't connect" : 'Nothing is broken'
  const { id } = cutOff[0]!
  return involved(id, failing) === involved(id, lab.goals) ? `${id} can't reach anything` : `${id} can't reach some machines`
}
