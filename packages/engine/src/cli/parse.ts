import { parseIp, prefixLength } from '../ip.ts'
import { canonicalInterface, isVlanId } from '../model.ts'

/**
 * A command is a pattern such as "ip address <ip> <mask>". Words can be shortened as long as
 * they stay unique, and <params> are checked and passed to `run` in order.
 */
export interface Command<Context> {
  pattern: string
  help: string
  run: (context: Context, args: string[]) => string | void
}

export type Match<Context> =
  | { kind: 'ok'; command: Command<Context>; args: string[] }
  | { kind: 'empty' | 'ambiguous' | 'incomplete' }
  | { kind: 'invalid'; column: number }

const PARAMS: Record<string, { help: string; accepts: (text: string) => boolean; clean?: (text: string) => string }> = {
  '<ip>': { help: 'A.B.C.D  IP address', accepts: (t) => parseIp(t) !== undefined, clean: tidyIp },
  '<mask>': { help: 'A.B.C.D  Subnet mask', accepts: (t) => prefixLength(t) !== undefined, clean: tidyIp },
  '<iface>': {
    help: 'Interface, such as g0/1',
    accepts: (t) => canonicalInterface(t) !== undefined,
    clean: (t) => canonicalInterface(t)!,
  },
  '<vlan>': { help: '<1-4094>  VLAN number', accepts: (t) => /^\d+$/.test(t) && isVlanId(Number(t)) },
  '<vlans>': { help: 'VLAN list, such as 10,20-30', accepts: (t) => parseVlanList(t) !== undefined },
  '<word>': { help: 'WORD', accepts: (t) => /^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(t) },
  '<line>': { help: 'LINE  Up to the end of the line', accepts: () => true },
}

/** "192.168.010.1" and "192.168.10.1" must compare equal later. */
function tidyIp(text: string): string {
  return text.split('.').map(Number).join('.')
}

export function parseVlanList(text: string): number[] | undefined {
  const ids = new Set<number>()
  for (const part of text.split(',')) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!match) return undefined
    const first = Number(match[1])
    const last = Number(match[2] ?? match[1])
    if (!isVlanId(first) || !isVlanId(last) || last < first) return undefined
    for (let id = first; id <= last; id++) ids.add(id)
  }
  return [...ids].sort((x, y) => x - y)
}

export function formatVlanList(ids: number[] | 'all'): string {
  if (ids === 'all') return '1-4094'
  if (ids.length === 0) return 'none'
  const runs: [number, number][] = []
  for (const id of ids) {
    const run = runs.at(-1)
    if (run && run[1] === id - 1) run[1] = id
    else runs.push([id, id])
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(',')
}

/** Lets "int g 0/1" work like "int g0/1", without touching free text. */
function joinInterface(line: string): string {
  if (/^\s*desc/i.test(line)) return line
  return line.replace(/([a-z]+) +(\d+\/[\d/]+)/gi, (all, type, slot) => (canonicalInterface(type + slot) ? type + slot : all))
}

interface Walk<Context> {
  alive: { command: Command<Context>; words: string[] }[]
  args: string[]
  used: number
  problem?: { kind: 'ambiguous' } | { kind: 'invalid'; column: number }
}

function walk<Context>(commands: Command<Context>[], line: string): Walk<Context> {
  const tokens = [...line.matchAll(/\S+/g)].map((m) => ({ text: m[0], column: m.index }))
  let alive = commands.map((command) => ({ command, words: command.pattern.split(' ') }))
  const args: string[] = []
  for (const [i, { text, column }] of tokens.entries()) {
    const typed = text.toLowerCase()
    const words = new Set(alive.map((a) => a.words[i]).filter((w) => w && !PARAMS[w] && w.startsWith(typed)))
    if (words.size) {
      const word = words.has(typed) ? typed : words.size === 1 ? [...words][0] : undefined
      if (!word) return { alive, args, used: i, problem: { kind: 'ambiguous' } }
      alive = alive.filter((a) => a.words[i] === word)
      continue
    }
    const param = alive.map((a) => a.words[i]).find((w) => w && PARAMS[w]?.accepts(text))
    if (!param) return { alive, args, used: i, problem: { kind: 'invalid', column } }
    alive = alive.filter((a) => a.words[i] === param)
    if (param === '<line>') {
      args.push(line.slice(column).trimEnd())
      return { alive, args, used: i + 1 }
    }
    args.push(PARAMS[param]!.clean?.(text) ?? text)
  }
  return { alive, args, used: tokens.length }
}

export function match<Context>(commands: Command<Context>[], raw: string): Match<Context> {
  const line = joinInterface(raw)
  if (!line.trim()) return { kind: 'empty' }
  const { alive, args, used, problem } = walk(commands, line)
  if (problem) return problem
  const done = alive.find((a) => a.words.length === used)
  return done ? { kind: 'ok', command: done.command, args } : { kind: 'incomplete' }
}

/** What `?` prints. "sh?" lists words that start with sh; "show ?" lists what can come next. */
export function help<Context>(commands: Command<Context>[], beforeMark: string, words: Record<string, string>): string {
  const line = joinInterface(beforeMark)
  const midWord = line !== '' && !/\s$/.test(line)
  const partial = midWord ? /\S+$/.exec(line)![0].toLowerCase() : ''
  const { alive, used, problem } = walk(commands, midWord ? line.slice(0, line.length - partial.length) : line)
  if (problem) return problem.kind === 'ambiguous' ? '% Ambiguous command' : '% Unrecognized command'
  const next = new Map<string, string>()
  for (const { command, words: pattern } of alive) {
    const word = pattern[used]
    if (word === undefined) {
      if (!midWord) next.set('<cr>', '')
    } else if (PARAMS[word]) {
      if (!midWord) next.set(PARAMS[word].help, '')
    } else if (word.startsWith(partial)) {
      next.set(word, pattern.length === used + 1 ? command.help : (words[word] ?? command.help))
    }
  }
  if (next.size === 0) return '% Unrecognized command'
  if (midWord) return [...next.keys()].sort().join('  ')
  return [...next]
    .sort(([a], [b]) => (a === '<cr>' ? 1 : b === '<cr>' ? -1 : a.localeCompare(b)))
    .map(([word, text]) => `  ${word.padEnd(16)}${text}`.trimEnd())
    .join('\n')
}

/** Words that could finish what is being typed, for the Tab key. */
export function complete<Context>(commands: Command<Context>[], line: string): string[] {
  const partial = /\S*$/.exec(line)![0]
  const { alive, used, problem } = walk(commands, line.slice(0, line.length - partial.length))
  if (problem) return []
  const words = alive.map((a) => a.words[used]).filter((w): w is string => !!w && !PARAMS[w])
  return [...new Set(words)].filter((w) => w.startsWith(partial.toLowerCase())).sort()
}
