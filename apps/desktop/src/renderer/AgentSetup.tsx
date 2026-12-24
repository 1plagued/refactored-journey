import { useEffect, useState } from 'react'
import type { AgentId, Agents } from '../shared/api.ts'
import { api } from './api.ts'

const KNOWN: Record<AgentId, { name: string; about: string; next: string }> = {
  'claude-desktop': {
    name: 'Claude app',
    about: 'Chat and the Code tab',
    next: 'Quit Claude and open it again to finish.',
  },
  'claude-code': {
    name: 'Claude Code',
    about: 'In a terminal',
    next: 'Start a new Claude Code session to use it.',
  },
}

export function AgentSetup({ onProblem }: { onProblem(error: unknown): void }) {
  const [setup, setSetup] = useState<Agents>()
  const [connecting, setConnecting] = useState<AgentId>()
  const [justConnected, setJustConnected] = useState<AgentId>()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const look = () => void api.agents().then(setSetup, onProblem)
    look()
    // The Claude app rewrites its settings while it runs, so make sure we are still in there.
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [onProblem])

  const connect = async (id: AgentId) => {
    setConnecting(id)
    try {
      setSetup(await api.connectAgent(id))
      setJustConnected(id)
    } catch (error) {
      onProblem(error)
    }
    setConnecting(undefined)
  }

  return (
    <section aria-labelledby="your-agent">
      <h2 id="your-agent">Your agent</h2>
      <p className="about">Connect it once, then ask for something like "give me a tier 2 ticket, no spoilers".</p>
      <ul className="agents">
        {setup?.agents.map(({ id, state }) => (
          <li key={id}>
            <strong>{KNOWN[id].name}</strong>
            <span role="status">{justConnected === id && state === 'connected' ? KNOWN[id].next : KNOWN[id].about}</span>
            {state === 'ready' && (
              <button disabled={connecting !== undefined} aria-label={`Connect ${KNOWN[id].name}`} onClick={() => connect(id)}>
                {connecting === id ? 'Connecting' : 'Connect'}
              </button>
            )}
            {state === 'connected' && <span className="connected">Connected</span>}
            {state === 'missing' && <span className="missing">Not on this computer</span>}
          </li>
        ))}
      </ul>
      {setup && (
        <details>
          <summary>Another agent</summary>
          <p>Most agents take this in their MCP settings:</p>
          <pre>{setup.settings}</pre>
          <button onClick={() => void api.copyAgentSettings().then(() => setCopied(true), onProblem)}>{copied ? 'Copied' : 'Copy'}</button>
        </details>
      )}
    </section>
  )
}
