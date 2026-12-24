import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { isDeepStrictEqual, promisify } from 'node:util'
import type { Agent, AgentId, Agents, Api } from '../shared/api.ts'
import { ownAppImage } from './appimage.ts'

const NAME = 'packetfall'

export type AgentApi = Pick<Api, 'agents' | 'connectAgent' | 'copyAgentSettings'>

export interface Computer {
  home: string
  /** Where apps keep their settings: AppData, Application Support or .config. */
  appData: string
  env: NodeJS.ProcessEnv
  /** This app's own program, and the MCP server that ships with it. */
  program: string
  server: string
  copy(text: string): void
}

/** How an agent starts our MCP server. Electron can act as plain Node, so nothing else has to be installed. */
interface Launch {
  command: string
  args: string[]
  env: Record<string, string>
}

type Settings = { mcpServers?: Record<string, Partial<Launch>> } & Record<string, unknown>

/** Setting up the agents we know. `computer` is asked each time, so tests can point it somewhere harmless. */
export function agentApi(computer: () => Computer): AgentApi {
  const launch = (at: Computer): Launch => ({
    ...(fromAppImage(at) ?? { command: at.program, args: [at.server] }),
    // An agent has to use the same lab folder as this window.
    env: { ELECTRON_RUN_AS_NODE: '1', ...(at.env['PACKETFALL_HOME'] && { PACKETFALL_HOME: at.env['PACKETFALL_HOME'] }) },
  })

  const isConnected = (settings: Settings | undefined, at: Computer): boolean => {
    const found = settings?.mcpServers?.[NAME]
    const { command, args, env } = launch(at)
    return found !== undefined && isDeepStrictEqual({ command: found.command, args: found.args, env: found.env }, { command, args, env })
  }

  const agents = async (): Promise<Agents> => {
    const at = computer()
    const state = (installed: boolean, file: string): Agent['state'] => {
      if (!installed) return 'missing'
      try {
        return isConnected(readSettings(file), at) ? 'connected' : 'ready'
      } catch {
        // Connecting will say what is wrong with the file.
        return 'ready'
      }
    }
    return {
      agents: [
        { id: 'claude-desktop', state: state(existsSync(dirname(desktopFile(at))), desktopFile(at)) },
        { id: 'claude-code', state: state(findClaude(at) !== undefined, codeFile(at)) },
      ],
      settings: JSON.stringify({ mcpServers: { [NAME]: launch(at) } }, null, 2),
    }
  }

  const connect: Record<AgentId, (at: Computer) => Promise<void>> = {
    async 'claude-desktop'(at) {
      const file = desktopFile(at)
      const settings = readSettings(file) ?? {}
      writeSettings(file, { ...settings, mcpServers: { ...settings.mcpServers, [NAME]: launch(at) } })
    },
    async 'claude-code'(at) {
      const claude = findClaude(at)
      if (!claude) throw new Error('Claude Code is not on this computer.')
      const run = (...args: string[]) =>
        // Apps opened from the desktop get a short PATH, and claude may need the programs next to it.
        promisify(execFile)(claude, ['mcp', ...args], { env: { ...at.env, PATH: [dirname(claude), at.env['PATH']].join(delimiter) }, timeout: 30_000 })
      try {
        // It won't replace an entry, such as one from before the app was moved.
        if (readSettings(codeFile(at))?.mcpServers?.[NAME]) await run('remove', NAME, '--scope', 'user')
        const { command, args, env } = launch(at)
        await run('add', NAME, '--scope', 'user', '--env', ...Object.entries(env).map(([k, v]) => `${k}=${v}`), '--', command, ...args)
      } catch (error) {
        const said = (error as { stderr?: string }).stderr?.trim()
        throw new Error(`Claude Code didn't accept the connection. ${said || (error as Error).message}`)
      }
    },
  }

  return {
    agents,
    async connectAgent(id) {
      if (!Object.hasOwn(connect, id)) throw new Error(`Packetfall can't set up ${id}.`)
      mustStayPut(computer())
      await connect[id](computer())
      return agents()
    },
    async copyAgentSettings() {
      mustStayPut(computer())
      computer().copy((await agents()).settings)
    },
  }
}

/**
 * An AppImage is unpacked into a new folder every time it runs. So agents start the file itself, and it finds the
 * server in whichever folder it got. Its launcher puts --no-sandbox first on some systems, which plain Node
 * refuses, but not when the flag is there already. After the -- Node ignores it.
 */
function fromAppImage({ program, server, env }: Computer): Pick<Launch, 'command' | 'args'> | undefined {
  const own = ownAppImage(program, env)
  if (!own) return undefined
  const path = JSON.stringify(server.slice(own.folder.length))
  return { command: own.file, args: ['-e', `import(require('node:url').pathToFileURL(process.env.APPDIR + ${path}))`, '--', '--no-sandbox'] }
}

/** Opened from its disk image or the Downloads folder, a Mac app runs from a place that is about to disappear. */
function mustStayPut({ program }: Computer): void {
  if (!/^\/Volumes\/Packetfall[^/]*\/Packetfall\.app\/|\/AppTranslocation\//.test(program)) return
  throw new Error("Agents can't find Packetfall where it is now. Quit it, drag it into your Applications folder and open it from there, then try again.")
}

const desktopFile = ({ appData }: Computer) => join(appData, 'Claude', 'claude_desktop_config.json')
const codeFile = ({ env, home }: Computer) => join(env['CLAUDE_CONFIG_DIR'] || home, '.claude.json')

function findClaude({ env, home }: Computer): string | undefined {
  const folders = [join(home, '.local', 'bin'), ...(env['PATH'] ?? '').split(delimiter).filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin']
  const program = process.platform === 'win32' ? 'claude.exe' : 'claude'
  return folders.map((folder) => join(folder, program)).find((path) => existsSync(path))
}

/** Undefined if there is no file yet. Throws if it isn't something we could safely add to. */
function readSettings(file: string): Settings | undefined {
  if (!existsSync(file)) return undefined
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  if (!text.trim()) return undefined
  const isObject = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)
  let settings: Settings | undefined
  try {
    settings = JSON.parse(text) as Settings
  } catch {}
  if (!isObject(settings) || !isObject(settings!.mcpServers ?? {})) {
    throw new Error(`${file} has a mistake in it, so Packetfall left it alone. Fix it, then try again.`)
  }
  return settings
}

/** These are someone else's settings, so swap in a finished file and keep its permissions. */
function writeSettings(file: string, settings: Settings): void {
  mkdirSync(dirname(file), { recursive: true })
  const target = existsSync(file) ? realpathSync(file) : file
  const temporary = `${target}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: existsSync(target) ? statSync(target).mode : 0o600 })
  renameSync(temporary, target)
}
