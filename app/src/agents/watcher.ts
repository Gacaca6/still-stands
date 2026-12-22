import type { Meko } from '../meko.ts'
import { Space } from '../space.ts'
import { patientFetch } from '../fetch.ts'
import { crossref, withdrawalIn, type Notice, type Record_ } from '../refs.ts'

export type Lookup = (dois: string[]) => Promise<Map<string, Record_>>
const official: Lookup = (dois) => crossref(dois, patientFetch)
const today = () => new Date().toISOString().slice(0, 10)

/**
 * Checks every paper the shared memory relies on against its official record, and saves what was withdrawn by `asOf`.
 * With `next`, it stops at the earliest withdrawal not yet known, so the story can be followed one event at a time.
 */
export async function watcher(meko: Meko, pack: string, options: { asOf?: string; next?: boolean; lookup?: Lookup } = {}) {
  const { asOf = today(), next = false, lookup = official } = options
  const space = await Space.open(meko, pack, 'watcher', `Check for withdrawals up to ${asOf}`)
  const studies = new Map((await space.all({ kind: 'finding' })).map((m) => [String(m.metadata!.doi), String(m.metadata!.study)]))
  const known = new Set((await space.all({ kind: 'withdrawal' })).map((m) => m.metadata!.doi))
  const dois = [...studies.keys()].filter((d) => !known.has(d))
  const records = dois.length ? await lookup(dois) : new Map<string, Record_>()
  const unchecked = dois.filter((d) => !records.has(d))
  let fresh: (Notice & { doi: string; study: string; title: string })[] = dois.flatMap((doi) => {
    const w = withdrawalIn(records.get(doi)?.updates ?? [], asOf)
    return w ? [{ ...w, doi, study: studies.get(doi)!, title: records.get(doi)!.title }] : []
  }).sort((a, b) => a.on.localeCompare(b.on))
  if (next) fresh = fresh.filter((w) => w.on === fresh[0].on)
  for (const w of fresh) {
    await space.remember(`The ${w.study} paper (${w.doi}) was withdrawn on ${w.on}. Official notice: ${w.notice}.`, { kind: 'withdrawal', ...w })
    // A lesson for every agent: promoted to collective memory, where any of them finds it before using the paper.
    await space.teach(`Lesson: do not use ${w.doi} (${w.study}). It was withdrawn on ${w.on}. Notice: ${w.notice} Title: ${w.title}`)
  }
  const missed = unchecked.length ? ` No official record found for ${unchecked.join(', ')}.` : ''
  await space.decide(`Has any paper we rely on been withdrawn${next ? '' : ` by ${asOf}`}?`,
    fresh.length ? fresh.map((w) => `Yes: ${w.study}, on ${w.on}`).join('. ') : 'No new withdrawals',
    `Checked ${dois.length - unchecked.length} of ${dois.length} papers against their official Crossref records.${missed}`,
    ['list the papers in memory', 'look up each official record', ...(fresh.length ? ['save the withdrawal', 'share the lesson with every agent'] : [])])
  if (!fresh.length) await space.remember(`No new withdrawals found on ${asOf}, among ${dois.length} papers.`, { kind: 'allclear', on: asOf, checked: dois.length - unchecked.length })
  return { checked: dois.length - unchecked.length, withdrawn: fresh, unchecked }
}
