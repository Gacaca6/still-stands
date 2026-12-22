import type { Case, Reading } from '../case.ts'
import type { Meko } from '../meko.ts'
import { Space } from '../space.ts'
import { tableRows } from '../source.ts'
import { askJson, MODEL } from '../model.ts'
import { whyNot, type Counts } from '../check.ts'

const n = { type: 'integer' }
const SCHEMA = { type: 'object', properties: { events1: n, total1: n, events2: n, total2: n }, required: ['events1', 'total1', 'events2', 'total2'] }

const TRIES = 4

export const prompt = (c: Case, row: string) =>
  `${c.source.prompt}\nRow: ${row}\nevents1/total1 is the first fraction in the row. events2/total2 is the second fraction. Give the four numbers.`

/** Reads each trial's figures and saves them, each tied to its source. `recorded` replays an earlier real reading instead of asking the model. */
export async function reader(meko: Meko, pack: string, c: Case, recorded?: Record<string, Reading>) {
  const space = await Space.open(meko, pack, 'reader', `Read ${c.source.where} of ${c.source.doi}`)
  const known = new Set((await space.all({ kind: 'finding', case: c.id })).map((m) => m.metadata!.doi))
  const rows = recorded ? [] : c.source.rows ?? await tableRows(c.source.pmcid)
  const readings: Record<string, Reading> = {}, refused: string[] = [], misread: string[] = []
  for (const t of c.trials) {
    if (known.has(t.doi)) continue
    const earlier = recorded?.[t.doi]
    const row = earlier?.row ?? rows.find((r) => r.startsWith(`${t.study} `))
    if (!row) { refused.push(`${t.study}: no row in the source`); continue }
    const model = earlier?.model ?? MODEL
    const saved = earlier && [...(earlier.misread ?? []), earlier.counts], wrong: Counts[] = []
    let read: Counts, problem: string | null
    for (let attempt = 1; ; attempt++) {
      read = saved ? saved[attempt - 1] : await askJson<Counts>(prompt(c, row), SCHEMA, attempt)
      problem = whyNot(row, read)
      if (!problem) break
      await space.decide(`What does the source say about the ${t.study} trial?`, 'Not saved', `The model's reading failed the check against the source: ${problem}.`, ['read the row', 'check every number against the row', 'refuse it and read again'])
      misread.push(`${t.study}: ${problem}`)
      wrong.push(read)
      if (attempt === (saved?.length ?? TRIES)) break
    }
    if (problem) { refused.push(`${t.study}: ${problem}`); continue }
    readings[t.doi] = { row, counts: read, model, on: earlier?.on ?? new Date().toISOString().slice(0, 10), ...(wrong.length && { misread: wrong }) }
    const text = `${t.study}: ${read.events1} of ${read.total1} had the outcome (${c.outcome}) with ${c.treatment}, and ${read.events2} of ${read.total2} without it.`
    await space.remember(text, { kind: 'finding', case: c.id, doi: t.doi, study: t.study, bias: t.bias, ...read, quote: row, read_from: c.source.doi, read_where: c.source.where, model, read_on: readings[t.doi].on })
    await space.decide(`What does the source say about the ${t.study} trial?`, text, `Every number was found in the source row: "${row}". Read by ${model} on ${readings[t.doi].on}.`, ['read the row', 'check every number against the row', 'save it with its source'])
  }
  return { saved: Object.keys(readings).length, already: known.size, refused, misread, readings }
}
