import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildNetwork, Network, Session, TEMPLATES } from '@packetfall/engine'
import { LineEditor } from '../src/renderer/line-editor.ts'

/** Just enough of a terminal to see what a person would see. */
class Screen {
  rows = ['']
  x = 0
  y = 0
  columns: number
  constructor(columns: number) {
    this.columns = columns
  }
  write(data: string): void {
    for (const part of data.match(/\x1b\[(\d*)([A-Z])|[\s\S]/g) ?? []) {
      const move = /^\x1b\[(\d*)([A-Z])$/.exec(part)
      const by = Number(move?.[1] || 1)
      if (move?.[2] === 'A') this.y -= by
      else if (move?.[2] === 'C') this.x += by
      else if (move?.[2] === 'J') {
        this.rows.length = this.y + 1
        this.rows[this.y] = this.rows[this.y]!.slice(0, this.x)
      } else if (move) throw new Error(`Unknown sequence ${JSON.stringify(part)}`)
      else if (part === '\r') this.x = 0
      else if (part === '\n') this.#down()
      else if (part !== '\x07') {
        if (this.x === this.columns) (this.x = 0), this.#down()
        const row = (this.rows[this.y] ?? '').padEnd(this.x)
        this.rows[this.y] = row.slice(0, this.x) + part + row.slice(this.x + 1)
        this.x++
      }
    }
  }
  #down(): void {
    this.y++
    this.rows[this.y] ??= ''
  }
}

function open(id: string, columns = 80) {
  const net = new Network(buildNetwork(TEMPLATES['branch-office']!.spec))
  const session = new Session(net, id)
  const editor = new LineEditor(session, columns)
  const screen = new Screen(columns)
  screen.write(editor.start())
  return { net, session, screen, type: (keys: string) => screen.write(editor.feed(keys)), last: () => screen.rows.at(-1) }
}

const UP = '\x1b[A'
const DOWN = '\x1b[B'
const LEFT = '\x1b[D'

test('typing a command runs it and shows the next prompt', () => {
  const { screen, type } = open('SW1')
  type('enable\r')
  assert.deepEqual(screen.rows, ['SW1>enable', 'SW1#'])
})

test('? answers at once and keeps what was typed', () => {
  const { screen, type, last } = open('SW1')
  type('show ?')
  assert.equal(screen.rows[0], 'SW1>show ?')
  assert.ok(screen.rows.some((row) => /^ {2}vlan/.test(row)))
  assert.equal(last(), 'SW1>show ')
  type('vlan\r')
  assert.ok(screen.rows.some((row) => row.includes('ACCOUNTING')))
})

test('Tab finishes a word, or as much of it as is certain', () => {
  const { type, last } = open('SW1')
  type('sh\t')
  assert.equal(last(), 'SW1>show ')
  type('i\t')
  assert.equal(last(), 'SW1>show i')
  type('nt\t')
  assert.equal(last(), 'SW1>show interfaces ')
})

test('the arrow keys edit in the middle of a line', () => {
  const { screen, type, last } = open('SW1')
  type(`shw${LEFT}o`)
  assert.equal(last(), 'SW1>show')
  assert.equal(screen.x, 'SW1>sho'.length)
  type('\x01\x0benable\r')
  assert.equal(last(), 'SW1#')
})

test('history brings back earlier commands and the unfinished one', () => {
  const { type, last } = open('SW1')
  type('enable\rshow vlan\rhalf')
  type(UP)
  assert.equal(last(), 'SW1#show vlan')
  type(UP + UP)
  assert.equal(last(), 'SW1#enable')
  type(DOWN + DOWN)
  assert.equal(last(), 'SW1#half')
})

test('Ctrl+Z leaves configuration mode, and Ctrl+C drops the line', () => {
  const { screen, session, type, last } = open('R1')
  type('en\rconf t\rint g0/0\rshut\x1a')
  assert.equal(session.prompt, 'R1#')
  assert.equal(last(), 'R1#')
  type('reload\x03')
  assert.deepEqual(screen.rows.slice(-2), ['R1#reload^C', 'R1#'])
})

test('Ctrl+Z does not run the half-typed command', () => {
  const { net, type } = open('R1')
  type('en\rconf t\rint g0/0\rshutdown\x1a')
  assert.equal(net.device('R1').interfaces[0]!.shutdown, false)
})

test('a line longer than the window wraps, and still edits cleanly', () => {
  const { screen, type } = open('SW1', 20)
  const text = 'show mac address-table and more'
  type(text)
  assert.equal(screen.rows.join(''), `SW1>${text}`)
  type('\x7f'.repeat(text.length))
  assert.deepEqual(screen.rows, ['SW1>'])
  assert.deepEqual([screen.x, screen.y], [4, 0])
})

test('a line that exactly fills the window keeps the cursor in the right place', () => {
  const { screen, type } = open('SW1', 10)
  type('abcdef')
  assert.deepEqual([screen.rows[0], screen.x, screen.y], ['SW1>abcdef', 0, 1])
  type('g\x7f\x7f')
  assert.equal(screen.rows.join(''), 'SW1>abcde')
  assert.deepEqual([screen.x, screen.y], [9, 0])
})

test('pasting several lines runs each one, whatever the line endings', () => {
  for (const ending of ['\n', '\r\n', '\r']) {
    const { net, session, type } = open('R1')
    type(['enable', 'conf t', 'hostname EDGE', 'end', ''].join(ending))
    assert.equal(net.device('R1').hostname, 'EDGE')
    assert.equal(session.prompt, 'EDGE#')
  }
})

test('a PC prompt gets a space, and its error caret still lines up', () => {
  const { screen, type } = open('ACCT-PC1')
  type('ping nowhere\r')
  assert.equal(screen.rows[0], 'C:\\> ping nowhere')
  assert.equal(screen.rows[1]!.indexOf('^'), screen.rows[0]!.indexOf('nowhere'))
})
