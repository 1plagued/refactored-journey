import type { NetworkConfig } from '@packetfall/engine'
import type { LabStore } from '@packetfall/store'
import type { AgentApi } from './agents.ts'
import type { UpdateApi } from './updates.ts'
import type { Api } from '../shared/api.ts'

/** The window's requests, answered from the same lab files the agent uses. */
export function labApi(store: LabStore): Omit<Api, keyof AgentApi | keyof UpdateApi> {
  const hintsGiven = (id: string) => store.load(id).fault?.hints.slice(0, store.hintsUsed(id)) ?? []
  return {
    async listLabs() {
      return store.list().map((lab) => ({
        id: lab.id,
        title: lab.title,
        status: store.status(lab),
        hintsUsed: store.hintsUsed(lab.id),
      }))
    },
    async newLab(tier) {
      if (tier !== undefined && ![1, 2, 3].includes(tier)) throw new Error('Tiers go from 1 to 3.')
      return store.createRandom(tier).id
    },
    async openLab(id) {
      const lab = store.load(id)
      return {
        id,
        title: lab.title,
        ticket: lab.ticket,
        broken: lab.fault !== undefined,
        devices: lab.baseline.devices,
        links: lab.baseline.links,
        network: store.network(lab),
        hints: hintsGiven(id),
        positions: store.positions(id),
      }
    },
    async saveNetwork(id, network: NetworkConfig) {
      // Players change settings, never which devices exist, so anything else is a bug.
      const names = (config: NetworkConfig) => config.devices.map((d) => d.id).join()
      if (names(network) !== names(store.load(id).baseline)) throw new Error('That network belongs to another lab.')
      store.saveNetwork(id, network)
    },
    async savePositions(id, positions) {
      const { devices } = store.load(id).baseline
      for (const [device, at] of Object.entries(positions)) {
        if (!devices.some((d) => d.id === device)) throw new Error(`There is no device called ${device}.`)
        if (!Number.isFinite(at?.x) || !Number.isFinite(at.y)) throw new Error(`${device} has no place on the map.`)
      }
      store.savePositions(id, positions)
    },
    async resetLab(id) {
      store.startOver(store.load(id))
    },
    async grade(id) {
      return store.grade(store.load(id))
    },
    async nextHint(id) {
      store.nextHint(store.load(id))
      return hintsGiven(id)
    },
  }
}
