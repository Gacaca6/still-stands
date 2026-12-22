import type { Meko } from '../meko.ts'
import { Space } from '../space.ts'
import { patientFetch } from '../fetch.ts'
import { checkRefs, findRefs, verdictOn } from '../refs.ts'

export class NothingToCheck extends Error {}

/** Checks the papers behind an answer someone pasted in. Lessons that other agents shared are used before any outside lookup. */
export async function checker(meko: Meko, pack: string, text: string, get = patientFetch as (url: string) => Promise<Response>) {
  const refs = findRefs(text)
  if (!refs.length) throw new NothingToCheck('We found no papers in that text. Include the DOI, PubMed or PMC links the answer cites.')
  if (refs.length > 40) throw new NothingToCheck(`That text cites ${refs.length} papers. Check up to 40 at a time.`)
  const space = await Space.open(meko, pack, 'checker', 'Check a pasted answer')
  const sources = await checkRefs(refs, get, async (doi) => {
    const lesson = await space.knowledge(`do not use ${doi}`, 'Lesson: ', `do not use ${doi} `)
    const m = lesson?.match(/withdrawn on (\S+)\. Notice: (\S+)(?: Title: (.+))?/)
    return m ? { on: m[1], notice: m[2], source: 'shared memory', title: m[3] } : null
  })
  const verdict = verdictOn(sources), remembered = sources.filter((s) => s.fromMemory).length
  await space.remember(verdict, { kind: 'check', text: text.slice(0, 4000), sources })
  await space.decide('Has any paper behind this pasted answer been withdrawn?', verdict,
    `Found ${sources.length} papers in the text. ${remembered ? `${remembered} already known from a lesson another agent shared. ` : ''}Checked ${sources.length - remembered} against the official records.`,
    ['find the papers it cites', 'look for shared lessons', 'check the official records', 'save the result'])
  return { verdict, sources }
}
