import { Session } from '../src/cli/session.ts'
import { createLab } from '../src/lab.ts'
import { Network } from '../src/network.ts'
import { TEMPLATES } from '../src/templates.ts'

export const office = () => createLab({ id: 'office', title: 'Office', spec: TEMPLATES['branch-office']!.spec })

/** A console on a fresh branch office, with a helper that types several lines. */
export function consoleOn(device: string) {
  const net = new Network(office().baseline)
  const session = new Session(net, device)
  return { net, session, type: (...lines: string[]) => lines.map((line) => session.exec(line)) }
}
