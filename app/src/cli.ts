import { parseArgs } from 'node:util'
import { readFileSync, writeFileSync } from 'node:fs'
import { Meko } from './meko.ts'
import { setup } from './setup.ts'
import { watcher } from './agents/watcher.ts'
import { corrector } from './agents/corrector.ts'
import { checker } from './agents/checker.ts'
import { readState } from './state.ts'
import { reportHtml } from './report.ts'

const { values, positionals } = parseArgs({ allowPositionals: true, options: { pack: { type: 'string', default: 'still-stands' }, 'as-of': { type: 'string' }, 'save-readings': { type: 'boolean' } } })
const meko = new Meko(), pack = values.pack
const run: Record<string, () => Promise<unknown>> = {
  setup: () => setup(meko, pack),
  read: async () => {
    const out = await setup(meko, pack, true)
    if (values['save-readings']) writeFileSync(new URL('../data/readings.json', import.meta.url), JSON.stringify(Object.assign({}, ...out.map((r) => r.readings)), null, 1) + '\n')
    return out.map(({ readings, ...r }) => r)
  },
  watch: () => watcher(meko, pack, { asOf: values['as-of'] }),
  next: () => watcher(meko, pack, { next: true }),
  correct: () => corrector(meko, pack),
  check: () => checker(meko, pack, readFileSync(positionals[1] ?? 0, 'utf8')),
  report: async () => { writeFileSync('report.html', reportHtml(await readState(meko, pack))); return 'Saved report.html' },
  state: () => readState(meko, pack),
}
if (!run[positionals[0]]) { console.error(`Usage: node src/cli.ts <${Object.keys(run).join('|')}> [--pack name] [--as-of YYYY-MM-DD]`); process.exit(2) }
const out = await run[positionals[0]]()
console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1))
