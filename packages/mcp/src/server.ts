import { randomInt } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { checkGoals, createLab, describeFailure, FAULT_TIERS, FAULT_TYPES, injectFault, symptoms, TEMPLATES } from '@packetfall/engine'
import type { Lab, NetworkSpec, Tier } from '@packetfall/engine'
import type { LabStore } from '@packetfall/store'
import { z } from 'zod'

const INSTRUCTIONS = `Packetfall is a network simulator. You set up a broken network and the person fixes it.

To make a lab: create_topology, then inject_fault, then write_ticket. Then tell them to run
"npm run play -- <lab id>" in the Packetfall folder.

- The engine decides what works. Never guess whether something is reachable: call check_solution.
- You are not told the cause of a fault, so you can't spoil it. If you asked for a specific fault
  type or device, don't mention it.
- Write tickets the way a frustrated user would: what they were doing and what failed, based on the
  symptoms. No networking diagnosis.
- When they are stuck, call give_hint and pass on that one hint. Don't add your own.`

const LAB_ID = z.string().describe('Lab id, as returned by create_topology')

const ENDPOINT = z.object({ device: z.string(), iface: z.string() })

const DEVICE = z.object({
  id: z.string().describe('Unique name, such as SW1 or ACCT-PC1'),
  kind: z.enum(['host', 'switch', 'router']),
  label: z.string().optional().describe('What it is for, in plain words'),
  gateway: z.string().optional().describe('Hosts only'),
  interfaces: z.array(
    z.object({
      name: z.string().describe('Such as FastEthernet0 or GigabitEthernet0/1'),
      description: z.string().optional(),
      ip: z.string().optional().describe('Hosts and routers only'),
      mask: z.string().optional().describe('Dotted, such as 255.255.255.0'),
      mode: z.enum(['access', 'trunk']).optional().describe('Switches only. Default access'),
      accessVlan: z.number().int().optional().describe('Switches only. Default 1'),
      nativeVlan: z.number().int().optional().describe('Trunks only. Default 1'),
      allowedVlans: z.union([z.array(z.number().int()), z.literal('all')]).optional().describe('Trunks only. Default all'),
    }),
  ),
  routes: z
    .array(z.object({ network: z.string(), mask: z.string(), nextHop: z.string() }))
    .optional()
    .describe('Routers only. The next hop must be on a directly connected network'),
  vlans: z.array(z.object({ id: z.number().int(), name: z.string().optional() })).optional().describe('Switches only'),
})

const TOPOLOGY = z.object({
  devices: z.array(DEVICE).min(2).max(60),
  links: z.array(z.object({ a: ENDPOINT, b: ENDPOINT })),
})

const outline = (lab: Lab) => ({
  devices: lab.baseline.devices.map(({ id, kind, label }) => ({ id, kind, label })),
  cables: lab.baseline.links.map(({ a, b }) => `${a.device} ${a.iface} <-> ${b.device} ${b.iface}`),
})

export function createServer(store: LabStore): McpServer {
  const server = new McpServer({ name: 'packetfall', version: '0.1.0' }, { instructions: INSTRUCTIONS })

  /** Problems go back as tool errors, so the agent can read them and try again. */
  const reply = (work: () => unknown) => {
    try {
      return { content: [{ type: 'text' as const, text: JSON.stringify(work(), null, 2) }] }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      return { isError: true, content: [{ type: 'text' as const, text }] }
    }
  }

  server.registerTool(
    'create_topology',
    {
      title: 'Create a network',
      description:
        'Make a new lab with a healthy network, from a template or your own design. Every pair of hosts must be able to ' +
        'reach each other unless listed in "isolated". Rejected, with reasons, if the network does not work.\n' +
        `Templates:\n${Object.entries(TEMPLATES).map(([name, t]) => `- ${name}: ${t.summary}`).join('\n')}\n` +
        'Not supported yet: router subinterfaces, layer 3 switches, DHCP, DNS, ACLs, spanning tree (so no switching loops).',
      inputSchema: {
        title: z.string().min(1).max(80).describe('Shown to the player. Must not hint at the fault'),
        template: z.enum(Object.keys(TEMPLATES) as [string, ...string[]]).optional(),
        topology: TOPOLOGY.optional(),
        isolated: z.array(z.tuple([z.string(), z.string()])).optional().describe('Pairs of hosts that must not reach each other'),
      },
    },
    ({ title, template, topology, isolated }) =>
      reply(() => {
        if (!template === !topology) throw new Error('Give either a template or a topology.')
        const spec = template ? TEMPLATES[template]!.spec : (topology as NetworkSpec)
        const lab = createLab({ id: store.newId(title), title, spec, ...(isolated && { isolated }) })
        store.save(lab)
        return { labId: lab.id, status: 'healthy', ...outline(lab), next: 'Call inject_fault to break it.' }
      }),
  )

  server.registerTool(
    'inject_fault',
    {
      title: 'Break the network',
      description:
        'Break a healthy lab. The engine picks a fault that fits, proves it breaks something and proves it can be fixed. ' +
        'Returns the symptoms only. Leave everything out for a surprise.\n' +
        `Types by tier: ${FAULT_TYPES.map((t) => `${t} (${FAULT_TIERS[t]})`).join(', ')}.`,
      inputSchema: {
        labId: LAB_ID,
        type: z.enum(FAULT_TYPES).optional(),
        tier: z.number().int().min(1).max(3).optional().describe('1 is easiest, 3 is hardest'),
        device: z.string().optional().describe('Only break this device'),
        seed: z.number().int().min(0).max(0xffffffff).optional().describe('Same seed, same fault'),
      },
    },
    ({ labId, type, tier, device, seed }) =>
      reply(() => {
        const lab = injectFault(store.load(labId), {
          seed: seed ?? randomInt(2 ** 32),
          ...(type && { type }),
          ...(tier && { tier: tier as Tier }),
          ...(device && { device }),
        })
        store.save(lab)
        return { labId, status: 'broken', symptoms: symptoms(lab), next: 'Call write_ticket, using only these symptoms.' }
      }),
  )

  server.registerTool(
    'write_ticket',
    {
      title: 'Write the ticket',
      description: 'Set the ticket the player reads. Describe what users see. Do not name a cause.',
      inputSchema: { labId: LAB_ID, ticket: z.string().min(1).max(2000) },
    },
    ({ labId, ticket }) =>
      reply(() => {
        const lab = store.load(labId)
        if (!lab.fault) throw new Error('Call inject_fault first, so the ticket matches the symptoms.')
        store.save({ ...lab, ticket })
        return { labId, status: 'ready', play: `npm run play -- ${labId}` }
      }),
  )

  server.registerTool(
    'check_solution',
    {
      title: 'Grade the fix',
      description: "Test the player's network as it is now. Once everything works, also returns what was wrong.",
      inputSchema: { labId: LAB_ID },
      annotations: { readOnlyHint: true },
    },
    ({ labId }) =>
      reply(() => {
        const lab = store.load(labId)
        if (!lab.fault) throw new Error('This lab has not been broken yet. Call inject_fault first.')
        const results = checkGoals(store.network(lab), lab.goals)
        const failing = results.filter((r) => !r.ok).map(describeFailure)
        const score = { passing: results.length - failing.length, total: results.length, hintsUsed: store.hintsUsed(labId) }
        return failing.length ? { solved: false, ...score, stillBroken: failing } : { solved: true, ...score, cause: lab.fault.cause }
      }),
  )

  server.registerTool(
    'give_hint',
    {
      title: 'Give the next hint',
      description: 'Get the next of three hints, from a nudge to nearly the answer. Only call this when the player asks for help.',
      inputSchema: { labId: LAB_ID },
    },
    ({ labId }) => reply(() => store.nextHint(store.load(labId))),
  )

  server.registerTool(
    'list_labs',
    {
      title: 'List labs',
      description: 'Every saved lab, newest first.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      reply(() =>
        store.list().map((lab) => ({
          labId: lab.id,
          title: lab.title,
          status: !lab.fault ? 'healthy' : checkGoals(store.network(lab), lab.goals).every((g) => g.ok) ? 'solved' : 'broken',
        })),
      ),
  )

  return server
}
