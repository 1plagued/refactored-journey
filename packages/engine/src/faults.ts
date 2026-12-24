import { formatIp, inSubnet, isHostAddress, maskFromPrefix, parseIp, prefixLength } from './ip.ts'
import { getDevice, getInterface, peerOf } from './model.ts'
import type { DeviceConfig, InterfaceConfig, NetworkConfig } from './model.ts'
import { shuffle } from './random.ts'

export const FAULT_TYPES = ['shut-interface', 'bad-gateway', 'wrong-vlan', 'wrong-mask', 'missing-route'] as const
export type FaultType = (typeof FAULT_TYPES)[number]
export type Tier = 1 | 2 | 3

export const FAULT_TIERS: Record<FaultType, Tier> = {
  'shut-interface': 1,
  'bad-gateway': 1,
  'wrong-vlan': 2,
  'wrong-mask': 2,
  'missing-route': 3,
}

export interface Fault {
  type: FaultType
  tier: Tier
  device: string
  /** What is wrong, for the debrief after the lab is solved. */
  cause: string
  /** CLI commands that repair it, typed on `device`. */
  fix: string[]
  /** From a nudge to nearly the answer. */
  hints: [string, string, string]
}

export interface Candidate {
  fault: Fault
  broken: NetworkConfig
}

type Finder = (config: NetworkConfig, random: () => number) => Candidate[]

/** Copy the network, break the copy, and pair it with the write-up. */
function candidate(
  config: NetworkConfig,
  type: FaultType,
  device: string,
  breakIt: (device: DeviceConfig) => void,
  story: Pick<Fault, 'cause' | 'fix' | 'hints'>,
): Candidate {
  const broken = structuredClone(config)
  breakIt(getDevice(broken, device))
  return { broken, fault: { type, tier: FAULT_TIERS[type], device, ...story } }
}

const cabled = (config: NetworkConfig, device: DeviceConfig): InterfaceConfig[] =>
  device.interfaces.filter((i) => !i.shutdown && peerOf(config, device.id, i.name))

const hostsWithGateway = (config: NetworkConfig) =>
  config.devices.flatMap((device) => {
    const iface = device.interfaces[0]
    if (device.kind !== 'host' || !device.gateway || !iface?.ip || !iface.mask) return []
    return [{ device, name: iface.name, ip: iface.ip, mask: iface.mask, gateway: device.gateway }]
  })

const shutInterface: Finder = (config) =>
  config.devices
    .filter((d) => d.kind !== 'host')
    .flatMap((device) =>
      cabled(config, device).map(({ name }) =>
        candidate(config, 'shut-interface', device.id, (d) => void (getInterface(d, name).shutdown = true), {
          cause: `${name} on ${device.id} was shut down.`,
          fix: [`interface ${name}`, 'no shutdown'],
          hints: [
            'Start at the bottom. Is every link between the working part and the broken part actually up?',
            `Look at the interfaces on ${device.id} with "show ip interface brief".`,
            `${name} on ${device.id} says "administratively down". Someone typed a command to do that.`,
          ],
        }),
      ),
    )

const badGateway: Finder = (config, random) => {
  const taken = new Set(config.devices.flatMap((d) => d.interfaces.map((i) => i.ip)))
  return hostsWithGateway(config).flatMap(({ device, ip, mask, gateway }) => {
    const wrong = shuffle([254, 253, 2, 3, 6], random)
      .map((last) => formatIp(((parseIp(gateway)! & 0xffffff00) | last) >>> 0))
      .find((g) => !taken.has(g) && inSubnet(g, ip, mask) && isHostAddress(g, mask))
    if (!wrong) return []
    return candidate(config, 'bad-gateway', device.id, (d) => void (d.gateway = wrong), {
      cause: `${device.id} used ${wrong} as its gateway. The router is ${gateway}.`,
      fix: [`ipconfig ${ip} ${mask} ${gateway}`],
      hints: [
        'Compare what the broken machine can reach inside its own subnet with what it can reach outside it.',
        `Run "ipconfig" on ${device.id} and compare it with a neighbor that works.`,
        `Try to ping the default gateway of ${device.id}. Is there a router at that address?`,
      ],
    })
  })
}

const wrongVlan: Finder = (config, random) =>
  config.devices
    .filter((d) => d.kind === 'switch')
    .flatMap((device) =>
      cabled(config, device).flatMap((iface) => {
        if (iface.mode !== 'access') return []
        const right = iface.accessVlan!
        const others = device.vlans!.map((v) => v.id).filter((id) => id !== right)
        // Another department's VLAN is a better mistake than VLAN 1.
        const wrong = shuffle(others.filter((id) => id !== 1), random)[0] ?? others[0]
        if (wrong === undefined) return []
        const { name } = iface
        const far = peerOf(config, device.id, name)!.device
        return candidate(config, 'wrong-vlan', device.id, (d) => void (getInterface(d, name).accessVlan = wrong), {
          cause: `${name} on ${device.id}, the port to ${far}, was in VLAN ${wrong} instead of ${right}.`,
          fix: [`interface ${name}`, `switchport access vlan ${right}`],
          hints: [
            'The links are up and the addresses look right. What else decides who can talk on a switch?',
            `Look at "show vlan brief" on ${device.id}. Is every port where it belongs?`,
            `Check the port on ${device.id} that goes to ${far}. Which VLAN should it be in?`,
          ],
        })
      }),
    )

const wrongMask: Finder = (config, random) =>
  hostsWithGateway(config).flatMap(({ device, name, ip, mask, gateway }) => {
    // Too small a subnet, so the gateway falls outside it. Too big a one could still work on real
    // gear, where proxy ARP hides it.
    const masks: string[] = []
    for (let length = prefixLength(mask)! + 1; length <= 30; length++) {
      const smaller = maskFromPrefix(length)
      if (isHostAddress(ip, smaller) && !inSubnet(gateway, ip, smaller)) masks.push(smaller)
    }
    const wrong = shuffle(masks, random)[0]
    if (!wrong) return []
    return candidate(config, 'wrong-mask', device.id, (d) => void (getInterface(d, name).mask = wrong), {
      cause: `${device.id} had the mask ${wrong} instead of ${mask}, so its gateway was outside its subnet.`,
      fix: [`ipconfig ${ip} ${mask} ${gateway}`],
      hints: [
        'Work out which addresses the broken machine thinks are on its own network.',
        `Run "ipconfig" on ${device.id} and read every line, not just the address.`,
        `With the mask on ${device.id}, is its default gateway inside its own subnet?`,
      ],
    })
  })

const missingRoute: Finder = (config) =>
  config.devices
    .filter((d) => d.kind === 'router')
    .flatMap((device) =>
      device.routes!.map((route) => {
        const { network, mask, nextHop } = route
        const remove = (d: DeviceConfig) =>
          void (d.routes = d.routes!.filter((r) => r.network !== network || r.mask !== mask || r.nextHop !== nextHop))
        return candidate(config, 'missing-route', device.id, remove, {
          cause: `${device.id} had no route to ${network}/${prefixLength(mask)}.`,
          fix: [`ip route ${network} ${mask} ${nextHop}`],
          hints: [
            'A ping needs a path there and a path back. Check both directions.',
            `Look at "show ip route" on ${device.id}. Which networks should be in there?`,
            `${device.id} doesn't know how to reach ${network}. Which neighbor does?`,
          ],
        })
      }),
    )

const FINDERS: Record<FaultType, Finder> = {
  'shut-interface': shutInterface,
  'bad-gateway': badGateway,
  'wrong-vlan': wrongVlan,
  'wrong-mask': wrongMask,
  'missing-route': missingRoute,
}

/** Every way this kind of fault could be applied to this network. Not yet proven to break it. */
export function findFaults(config: NetworkConfig, type: FaultType, random: () => number): Candidate[] {
  return FINDERS[type](config, random)
}
