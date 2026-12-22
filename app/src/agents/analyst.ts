import type { Case, Question } from '../case.ts'
import type { Meko, Memory } from '../meko.ts'
import { Space } from '../space.ts'
import { pool } from '../stats/pool.ts'
import type { Pooled, Study } from '../stats/types.ts'
import { figures, plainAnswer } from '../words.ts'

export const toStudy = (m: Memory): Study => {
  const d = m.metadata as Record<string, never>
  return { id: d.doi, label: d.study, doi: d.doi, kind: 'binary', events1: d.events1, total1: d.total1, events2: d.events2, total2: d.total2 }
}
export const highRisk = (list: Memory[]) => list.filter((m) => m.metadata!.bias === 'high').length
export const numbers = (p: Pooled) => ({ estimate: p.estimate, low: p.low, high: p.high, trials: p.studies, weights: p.weights })

/** Answers a question from the shared findings, and saves the answer with the exact findings it used. */
export async function analyst(meko: Meko, pack: string, c: Case, q: Question) {
  const space = await Space.open(meko, pack, 'analyst', q.text), question = `${c.id}/${q.id}`
  const current = await space.all({ kind: 'answer', question })
  if (current.length > 0) return { question, answer: current[0].memory, already: true }
  const found = await space.find(`${c.outcome} with ${c.treatment}`, { kind: 'finding', case: c.id, ...q.where })
  // A search that quietly returned too few findings would give a wrong answer that looks right.
  const wanted = c.trials.filter((t) => Object.entries(q.where).every(([k, v]) => t[k as 'bias'] === v))
  const missing = wanted.filter((t) => !found.some((m) => m.metadata!.doi === t.doi))
  if (missing.length > 0) throw new Error(`Can't answer "${question}": no finding for ${missing.map((t) => t.study).join(', ')}`)
  const pooled = pool(found.map(toStudy), c.measure, c.model)
  if (!pooled) throw new Error(`Can't answer "${question}": no trial has anything to compare`)
  const text = plainAnswer(pooled, c.treatment, c.outcome, highRisk(found))
  await space.remember(text, {
    kind: 'answer', question, asked: q.text, version: 1, conversation: space.conversation, used: found.map((m) => m.id), ...numbers(pooled),
    treatment: c.treatment, outcome: c.outcome, measure: c.measure, model: c.model, note: c.note, source_doi: c.source.doi, source_title: c.source.title, source_year: c.source.year,
  })
  await space.decide(q.text, text, `Combined ${found.length} findings: ${figures(pooled)}. Every trial in the source was found before answering.`,
    ['look up the findings', 'check none is missing', 'combine them', 'save the answer with the findings it used'])
  return { question, answer: text, already: false }
}
