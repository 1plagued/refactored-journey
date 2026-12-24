import { createInterface } from 'node:readline'
import { checkGoals, describeFailure, Network, Session, shortInterface } from '@packetfall/engine'
import type { Lab } from '@packetfall/engine'
import type { LabStore } from '@packetfall/store'

const COMMANDS: Record<string, string> = {
  'connect <device>': 'Open a console on a device. Its name alone works too',
  map: 'Show the devices and cables',
  ticket: 'Read the ticket again',
  check: 'See if you fixed it',
  hint: 'Get a hint. There are three',
  reset: 'Put the network back to how it was when you started',
  quit: 'Leave. Your changes are kept',
}

const HELP = [
  ...Object.entries(COMMANDS).map(([name, text]) => `  ${name.padEnd(18)}${text}`),
  '',
  'On a device, end a line with ? for help, press Tab to finish a word, and type exit to come back here.',
].join('\n')

const heading = (text: string): string => `\n${text}\n${'-'.repeat(text.length)}`

function map({ baseline }: Lab): string {
  const width = Math.max(...baseline.devices.map((d) => d.id.length)) + 2
  const end = (e: { device: string; iface: string }) => `${e.device} ${shortInterface(e.iface)}`
  const cables = baseline.links.map(({ a, b }) => [end(a), end(b)] as const)
  const left = Math.max(0, ...cables.map(([a]) => a.length))
  return [
    'Devices',
    ...baseline.devices.map((d) => `  ${d.id.padEnd(width)}${d.kind.padEnd(8)}${d.label ?? ''}`.trimEnd()),
    '',
    'Cables',
    ...cables.map(([a, b]) => `  ${a.padEnd(left)} --- ${b}`),
  ].join('\n')
}

export async function play(options: {
  lab: Lab
  store: LabStore
  input: NodeJS.ReadableStream
  output: NodeJS.WritableStream
}): Promise<void> {
  const { lab, store, input, output } = options
  const say = (text: string) => void (text && output.write(`${text}\n`))
  let net = new Network(store.network(lab))
  let session: Session | undefined

  const words = () => [...Object.keys(COMMANDS).map((c) => c.split(' ')[0]!), ...lab.baseline.devices.map((d) => d.id)]
  const terminal = 'isTTY' in output && output.isTTY === true
  const reader = createInterface({
    input,
    output,
    terminal,
    completer: (line: string): [string[], string] => {
      const partial = /\S*$/.exec(line)![0]
      const all = session ? session.complete(line) : words().filter((w) => w.toLowerCase().startsWith(partial.toLowerCase()))
      return [all.map((w) => `${w} `), partial]
    },
  })

  // Ctrl+C leaves the game. Without this, readline would pause and strand the loop below.
  reader.on('SIGINT', () => reader.close())

  const check = (): string => {
    const results = checkGoals(net.config, lab.goals)
    const failing = results.filter((r) => !r.ok)
    if (failing.length) {
      return [`Not yet. ${results.length - failing.length} of ${results.length} checks pass.`, ...failing.map((f) => `  ${describeFailure(f)}`)].join('\n')
    }
    const used = store.hintsUsed(lab.id)
    return [
      `Fixed. All ${results.length} checks pass, with ${used} hint${used === 1 ? '' : 's'} used.`,
      ...(lab.fault ? [`What was wrong: ${lab.fault.cause}`] : []),
    ].join('\n')
  }

  const lobby = (line: string): 'quit' | void => {
    const [first = '', second] = line.trim().split(/\s+/)
    const name = first.toLowerCase()
    const wanted = (name === 'connect' ? (second ?? '') : first).toLowerCase()
    if (name === '') return
    if (name === 'quit' || name === 'exit') return 'quit'
    if (name === 'help' || name === '?') return say(HELP)
    if (name === 'map') return say(map(lab))
    if (name === 'ticket') return say(lab.ticket)
    if (name === 'check') return say(check())
    if (name === 'hint') {
      if (!lab.fault) return say("Nothing is broken in this lab, so there's nothing to hint at.")
      const { hint, number, of } = store.nextHint(lab)
      return say(`Hint ${number} of ${of}: ${hint}`)
    }
    if (name === 'reset') {
      const start = structuredClone(lab.broken ?? lab.baseline)
      store.saveNetwork(lab.id, start)
      net = new Network(start)
      return say('The network is back to how it was when you started.')
    }
    const device = lab.baseline.devices.find((d) => d.id.toLowerCase() === wanted)
    if (device) session = new Session(net, device.id)
    else say(name === 'connect' ? `There is no device called "${second ?? ''}". Type map to see them.` : `I don't know "${first}". Type help.`)
  }

  say(heading(lab.title))
  say(lab.ticket || 'Nothing is broken here. Have a look around.')
  say('\nType help to see what you can do.')

  const prompt = () => {
    reader.setPrompt(session ? session.prompt + (session.prompt.endsWith('\\>') ? ' ' : '') : 'packetfall> ')
    reader.prompt()
  }
  prompt()
  for await (const line of reader) {
    if (session) {
      say(session.exec(line))
      store.saveNetwork(lab.id, net.config)
      if (session.closed) session = undefined
    } else if (lobby(line) === 'quit') break
    prompt()
  }
  reader.close()
}
