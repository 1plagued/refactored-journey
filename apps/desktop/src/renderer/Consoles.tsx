import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useEffect, useRef } from 'react'
import type { Bench } from './bench.ts'

const FONT = { family: '"JetBrains Mono"', size: 13 }

const THEME = {
  background: '#0e1519',
  foreground: '#d5dfe5',
  cursor: '#4fb8e0',
  cursorAccent: '#0e1519',
  selectionBackground: '#2b5468',
}

export function Consoles({ tabs, active, bench, onSelect, onClose, onType }: {
  tabs: string[]
  active: string | undefined
  bench: Bench
  onSelect(device: string): void
  onClose(device: string): void
  onType(device: string, keys: string): string
}) {
  return (
    <section className="consoles" aria-label="Consoles">
      {tabs.length === 0 && <p className="empty">Pick a device on the map to open its console.</p>}
      {tabs.length > 0 && (
        <div className="tabs" role="tablist">
          {tabs.map((id) => (
            <div key={id} className="tab" role="presentation" data-active={id === active || undefined}>
              <button role="tab" aria-selected={id === active} aria-controls={`console-${id}`} onClick={() => onSelect(id)}>
                {id}
              </button>
              <button className="close" aria-label={`Close ${id}`} onClick={() => onClose(id)}>
                <svg viewBox="0 0 10 10" aria-hidden="true">
                  <path d="M2 2l6 6M8 2l-6 6" />
                </svg>
              </button>
            </div>
          ))}
        </div>
      )}
      {tabs.length > 0 && (
        <div className="screens">
          {tabs.map((id) => (
            <Console key={id} device={id} visible={id === active} bench={bench} onType={onType} />
          ))}
        </div>
      )}
    </section>
  )
}

function Console({ device, visible, bench, onType }: {
  device: string
  visible: boolean
  bench: Bench
  onType(device: string, keys: string): string
}) {
  const host = useRef<HTMLDivElement>(null)
  const terminal = useRef<Terminal>(undefined)

  useEffect(() => {
    const element = host.current!
    const term = new Terminal({
      fontFamily: `${FONT.family}, monospace`,
      fontSize: FONT.size,
      lineHeight: 1.25,
      theme: THEME,
      cursorBlink: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      scrollback: 5000,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    const editor = bench.console(device)
    // Windows and Linux copy and paste with Ctrl, which a terminal would otherwise swallow. Ctrl+C
    // still cancels the line when nothing is selected. Macs use Cmd, so there is no clash.
    term.attachCustomKeyEventHandler((event) => {
      if (!event.ctrlKey || navigator.platform.startsWith('Mac')) return true
      const key = event.key.toLowerCase()
      return !(key === 'v' || (key === 'c' && term.hasSelection()))
    })

    let disposed = false
    const observer = new ResizeObserver(() => {
      // A hidden tab has no size, and fitting to it would squash the text to one column.
      if (element.clientWidth) fit.fit()
    })
    // The terminal measures its font once, so it has to be loaded first.
    void document.fonts.load(`${FONT.size}px ${FONT.family}`).then(() => {
      if (disposed) return
      term.open(element)
      term.textarea?.setAttribute('aria-label', `${device} console`)
      term.onResize(({ cols }) => editor.resize(cols))
      fit.fit()
      editor.resize(term.cols)
      term.write(`${device} console. Type ? for help.\r\n\r\n${editor.start()}`)
      term.onData((keys) => term.write(onType(device, keys)))
      observer.observe(element)
      term.focus()
    })
    terminal.current = term
    return () => {
      disposed = true
      observer.disconnect()
      term.dispose()
    }
  }, [bench, device, onType])

  useEffect(() => {
    if (visible) terminal.current?.focus()
  }, [visible])

  return <div id={`console-${device}`} role="tabpanel" aria-label={device} className="screen" hidden={!visible} ref={host} />
}
