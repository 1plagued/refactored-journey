import { randomInt } from 'node:crypto'
import { createLab, injectFault, TEMPLATES } from '@packetfall/engine'
import type { Lab } from '@packetfall/engine'
import { LabStore } from '@packetfall/store'
import { play } from './play.ts'

const USAGE = `Usage:
  npm run play              Play the newest lab, or make one if there are none
  npm run play -- <lab id>  Play one lab
  npm run play -- --new     Make a random broken lab and play it
  npm run play -- --list    List your labs`

const store = new LabStore()

function randomLab(): Lab {
  const title = 'Branch office'
  const healthy = createLab({ id: store.newId(title), title, spec: TEMPLATES['branch-office']!.spec })
  const lab = injectFault(healthy, { seed: randomInt(2 ** 32) })
  store.save(lab)
  return lab
}

try {
  const [choice, ...extra] = process.argv.slice(2)
  if (extra.length || choice === '--help' || choice === '-h') console.log(USAGE)
  else if (choice === '--list') {
    const labs = store.list()
    console.log(labs.length ? labs.map((lab) => `${lab.id}  ${lab.title}`).join('\n') : 'No labs yet.')
  } else {
    const lab = choice === '--new' ? randomLab() : choice ? store.load(choice) : (store.list()[0] ?? randomLab())
    await play({ lab, store, input: process.stdin, output: process.stdout })
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
