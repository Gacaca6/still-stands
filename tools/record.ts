/** Runs the whole story against a real Meko and saves every state, for the hosted page. Usage: MEKO_TOKEN=... node tools/record.ts */
import { writeFileSync } from 'node:fs'
import { Meko } from '../app/src/meko.ts'
import { Space } from '../app/src/space.ts'
import { setup } from '../app/src/setup.ts'
import { watcher } from '../app/src/agents/watcher.ts'
import { corrector } from '../app/src/agents/corrector.ts'
import { readState, type State } from '../app/src/state.ts'

const meko = new Meko(), pack = `record-${Date.now()}`, states: State[] = []
await setup(meko, pack)
states.push(await readState(meko, pack))
while (!states.at(-1)!.allClear) {
  await watcher(meko, pack, { next: true })
  await corrector(meko, pack)
  states.push(await readState(meko, pack))
}
const s = await Space.existing(meko, pack)
await meko.tool('datapack_delete', { datapack_id: s.id, conversation_id: s.conversation })
writeFileSync(new URL('../app/web/recorded.json', import.meta.url), JSON.stringify({ on: new Date().toISOString().slice(0, 10), states }))
console.log(states.map((x) => `${x.clock} clear=${x.allClear} versions=${x.answers.map((a) => a.versions.length)} decisions=${x.decisions.length}`).join('\n'))
