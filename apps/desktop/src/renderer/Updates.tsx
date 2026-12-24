import { useEffect, useState } from 'react'
import type { UpdateStatus } from '../shared/api.ts'
import { api } from './api.ts'

const SAYS: Record<UpdateStatus['state'], (status: UpdateStatus) => string> = {
  unchecked: ({ version }) => `Version ${version}`,
  checking: ({ version }) => `Version ${version}`,
  source: ({ version }) => `Version ${version}, running from source. Get the newest code with git pull.`,
  current: ({ version }) => `Version ${version} is the newest.`,
  available: ({ version, next }) => `Version ${next} is out. You have ${version}.`,
  downloading: ({ next, percent }) => `Downloading version ${next}: ${percent}%`,
  ready: ({ next }) => `Version ${next} is ready. Your tickets are saved.`,
}

export function Updates({ onProblem }: { onProblem(error: unknown): void }) {
  const [status, setStatus] = useState<UpdateStatus>()
  useEffect(() => {
    api.updateStatus().then(setStatus, onProblem)
    return api.onUpdateStatus(setStatus)
  }, [onProblem])
  if (!status) return null

  const button = (label: string, work: () => Promise<void>) => <button onClick={() => work().catch(onProblem)}>{label}</button>
  return (
    <footer className="updates">
      <span role="status">{SAYS[status.state](status)}</span>
      {status.state === 'checking' && <button disabled>Checking</button>}
      {['unchecked', 'source', 'current'].includes(status.state) && button('Check for updates', api.checkForUpdates)}
      {status.state === 'available' && button(status.manual ? 'Download' : 'Update', api.getUpdate)}
      {status.state === 'ready' && button('Restart to finish', api.installUpdate)}
    </footer>
  )
}
