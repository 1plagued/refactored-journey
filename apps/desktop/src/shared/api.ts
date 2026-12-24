import type { DeviceConfig, Link, NetworkConfig, Tier } from '@packetfall/engine'
import type { Grade, Positions } from '@packetfall/store'

export interface LabSummary {
  id: string
  title: string
  status: 'healthy' | 'broken' | 'solved'
  hintsUsed: number
}

/** What the window gets when a lab opens. The fault is left out, so it can't leak into the page. */
export interface OpenLab {
  id: string
  title: string
  ticket: string
  broken: boolean
  /** The network as designed, for the map. */
  devices: DeviceConfig[]
  links: Link[]
  /** The network as the player left it. */
  network: NetworkConfig
  /** Hints already given. */
  hints: string[]
  /** Devices the player moved on the map. */
  positions: Positions
}

export type AgentId = 'claude-desktop' | 'claude-code'

export interface Agent {
  id: AgentId
  /** Whether it is on this computer, and whether it already knows how to start our MCP server. */
  state: 'missing' | 'ready' | 'connected'
}

export interface Agents {
  agents: Agent[]
  /** What to paste into any other agent's MCP settings. */
  settings: string
}

/** Everything the window can ask the main process to do. */
export interface Api {
  listLabs(): Promise<LabSummary[]>
  newLab(tier?: Tier): Promise<string>
  openLab(id: string): Promise<OpenLab>
  saveNetwork(id: string, network: NetworkConfig): Promise<void>
  savePositions(id: string, positions: Positions): Promise<void>
  resetLab(id: string): Promise<void>
  grade(id: string): Promise<Grade>
  nextHint(id: string): Promise<string[]>
  agents(): Promise<Agents>
  connectAgent(id: AgentId): Promise<Agents>
  copyAgentSettings(): Promise<void>
}

/** What the page sees as `window.packetfall`. */
export interface Bridge extends Api {
  /** Calls back when another program, such as your agent, changes a lab. Returns a way to stop. */
  onLabsChanged(listener: () => void): () => void
}

/** The one message the main process sends without being asked. */
export const LABS_CHANGED = 'labs-changed'

export const API_METHODS: (keyof Api)[] = [
  'listLabs',
  'newLab',
  'openLab',
  'saveNetwork',
  'savePositions',
  'resetLab',
  'grade',
  'nextHint',
  'agents',
  'connectAgent',
  'copyAgentSettings',
]
