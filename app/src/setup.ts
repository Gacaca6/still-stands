import type { Meko } from './meko.ts'
import { Space } from './space.ts'
import { loadCases, loadReadings } from './case.ts'
import { RULES } from './rules.ts'
import { reader } from './agents/reader.ts'
import { analyst } from './agents/analyst.ts'

/** Fills a new workspace: the house rules, the findings the Reader took from the papers, and the first answers. */
export async function setup(meko: Meko, pack: string, live = false) {
  const space = await Space.open(meko, pack, 'setup', 'Share the house rules')
  for (const rule of RULES) if (!(await space.knowledge(rule.slice(6), 'Rule: ', rule.slice(6)))) await space.teach(rule)
  const report = []
  for (const c of loadCases()) {
    const read = await reader(meko, pack, c, live ? undefined : loadReadings())
    if (read.refused.length) throw new Error(`The Reader refused: ${read.refused.join('; ')}`)
    report.push(read)
    for (const q of c.questions) await analyst(meko, pack, c, q)
  }
  return report
}
