/** What the editor needs from the device it is connected to. */
export interface Device {
  readonly prompt: string
  exec(line: string): string
  complete(line: string): string[]
}

const BELL = '\x07'
const HISTORY_LIMIT = 100
/** One key at a time: an escape sequence, or a single character. */
const KEYS = /\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]|\x1b.?|[\s\S]/gu

/**
 * Turns keystrokes into device commands, the way a console port does. It takes what the terminal
 * sends and returns what to print, so it needs no terminal to test.
 */
export class LineEditor {
  #device: Device
  #columns: number
  #line = ''
  #cursor = 0
  /** Which row of the wrapped line the cursor is on. */
  #row = 0
  #history: string[] = []
  #recalled = 0
  /** What was being typed before the up arrow was pressed. */
  #draft = ''

  constructor(device: Device, columns = 80) {
    this.#device = device
    this.#columns = columns
  }

  resize(columns: number): void {
    this.#columns = Math.max(1, columns)
  }

  start(): string {
    this.#row = 0
    return this.#draw()
  }

  feed(data: string): string {
    // Pasted text can use any line ending. Each one is a single Enter.
    return (data.replace(/\r\n?|\n/g, '\r').match(KEYS) ?? []).map((key) => this.#key(key)).join('')
  }

  #key(key: string): string {
    switch (key) {
      case '\r':
        return this.#enter()
      case '\t':
        return this.#tab()
      case '?':
        return this.#finish('?', this.#line, (line) => this.#device.exec(`${line}?`))
      case '\x03': // Ctrl+C
        return this.#finish('^C')
      case '\x1a': // Ctrl+Z
        if (!this.#device.prompt.includes('(config')) return BELL
        return this.#finish('^Z', '', () => this.#device.exec('end'))
      case '\x7f':
      case '\b':
        return this.#cursor ? this.#replace(this.#cursor - 1, this.#cursor, '') : BELL
      case '\x1b[3~': // Delete
      case '\x04': // Ctrl+D
        return this.#replace(this.#cursor, this.#cursor + 1, '')
      case '\x17': { // Ctrl+W
        const start = /\S*\s*$/.exec(this.#line.slice(0, this.#cursor))!.index
        return this.#replace(start, this.#cursor, '')
      }
      case '\x15': // Ctrl+U
        return this.#replace(0, this.#cursor, '')
      case '\x0b': // Ctrl+K
        return this.#replace(this.#cursor, this.#line.length, '')
      case '\x1b[D':
      case '\x1bOD':
      case '\x02': // Ctrl+B
        return this.#move(this.#cursor - 1)
      case '\x1b[C':
      case '\x1bOC':
      case '\x06': // Ctrl+F
        return this.#move(this.#cursor + 1)
      case '\x1b[H':
      case '\x1bOH':
      case '\x01': // Ctrl+A
        return this.#move(0)
      case '\x1b[F':
      case '\x1bOF':
      case '\x05': // Ctrl+E
        return this.#move(this.#line.length)
      case '\x1b[A':
      case '\x1bOA':
      case '\x10': // Ctrl+P
        return this.#recall(this.#recalled - 1)
      case '\x1b[B':
      case '\x1bOB':
      case '\x0e': // Ctrl+N
        return this.#recall(this.#recalled + 1)
    }
    if (key < ' ' || key.startsWith('\x1b')) return ''
    return this.#replace(this.#cursor, this.#cursor, key)
  }

  #enter(): string {
    const line = this.#line
    if (line.trim() && this.#history.at(-1) !== line) this.#history.push(line)
    if (this.#history.length > HISTORY_LIMIT) this.#history.shift()
    return this.#finish('', '', () => this.#device.exec(line))
  }

  #tab(): string {
    if (this.#cursor !== this.#line.length) return BELL
    const words = this.#device.complete(this.#line)
    if (!words.length) return BELL
    let shared = words[0]!
    while (!words.every((word) => word.startsWith(shared))) shared = shared.slice(0, -1)
    const start = /\S*$/.exec(this.#line)!.index
    if (words.length > 1 && shared.length <= this.#line.length - start) return BELL
    return this.#replace(start, this.#line.length, words.length === 1 ? `${shared} ` : shared)
  }

  #recall(index: number): string {
    if (index < 0 || index > this.#history.length) return BELL
    if (this.#recalled === this.#history.length) this.#draft = this.#line
    this.#recalled = index
    this.#line = this.#history[index] ?? this.#draft
    this.#cursor = this.#line.length
    return this.#draw()
  }

  #replace(from: number, to: number, text: string): string {
    this.#line = this.#line.slice(0, from) + text + this.#line.slice(to)
    this.#cursor = from + text.length
    return this.#draw()
  }

  #move(to: number): string {
    this.#cursor = Math.min(Math.max(to, 0), this.#line.length)
    return this.#draw()
  }

  /**
   * Leave the typed line on screen, run something, print its output below and start a new prompt.
   * The old line is drawn first, because running a command can change the prompt.
   */
  #finish(echo: string, next = '', run: (line: string) => string = () => ''): string {
    const typed = this.#move(this.#line.length)
    const output = run(this.#line)
    this.#line = next
    this.#cursor = next.length
    this.#row = 0
    this.#recalled = this.#history.length
    const body = output ? `${output.replace(/\n/g, '\r\n')}\r\n` : ''
    return `${typed}${echo}\r\n${body}${this.#draw()}`
  }

  /** Repaint the prompt and line, which may wrap over several rows, and place the cursor. */
  #draw(): string {
    const { prompt } = this.#device
    const text = prompt + this.#line
    const cursor = prompt.length + this.#cursor
    const row = (at: number) => Math.floor(at / this.#columns)

    let out = `${this.#row ? `\x1b[${this.#row}A` : ''}\r\x1b[J${text}`
    // A terminal waits at the right edge until the next character, so push it onto the next row.
    if (text.length && text.length % this.#columns === 0) out += '\r\n'
    const up = row(text.length) - row(cursor)
    if (up) out += `\x1b[${up}A`
    out += '\r'
    const column = cursor % this.#columns
    if (column) out += `\x1b[${column}C`
    this.#row = row(cursor)
    return out
  }
}
