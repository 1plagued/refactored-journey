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

export interface UpdateStatus {
  /** The version that is running. */
  version: string
  /** `source` means this copy runs from the code, so there is nothing to install. */
  state: 'unchecked' | 'checking' | 'source' | 'current' | 'available' | 'downloading' | 'ready'
  /** The newer version, once one is found. */
  next?: string
  percent?: number
  /** This system can't install updates by itself, so the player has to download it. */
  manual?: boolean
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
  updateStatus(): Promise<UpdateStatus>
  checkForUpdates(): Promise<void>
  /** Downloads the update, or opens the download page where it has to be done by hand. */
  getUpdate(): Promise<void>
  installUpdate(): Promise<void>
}

/** What the page sees as `window.packetfall`. */
export interface Bridge extends Api {
  /** Calls back when another program, such as your agent, changes a lab. Returns a way to stop. */
  onLabsChanged(listener: () => void): () => void
  onUpdateStatus(listener: (status: UpdateStatus) => void): () => void
}

/** The messages the main process sends without being asked. */
export const LABS_CHANGED = 'labs-changed'
export const UPDATE_STATUS = 'update-status'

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
  'updateStatus',
  'checkForUpdates',
  'getUpdate',
  'installUpdate',
]
