import type { Meko, Memory } from '../meko.ts'
import { Space } from '../space.ts'
import { pool } from '../stats/pool.ts'
import type { Measure, Model } from '../stats/types.ts'
import { compare } from '../stats/verdict.ts'
import { figures, plainAnswer } from '../words.ts'
import { highRisk, numbers, toStudy } from './analyst.ts'

const VERDICT = {
  stands: 'The conclusion is the same, but the numbers moved',
  changed: 'The conclusion changed',
  'nothing-left': 'No evidence is left',
}
const RULE = {
  stands: 'conclusion still holds after a withdrawal', changed: 'conclusion counts as changed', 'nothing-left': 'no trials are left',
}
const used = (m: Memory) => m.metadata!.used as string[]

/** For each withdrawal, finds every answer that used the paper, works it out again and saves the correction. It needs nothing but Meko. */
export async function corrector(meko: Meko, pack: string) {
  const space = await Space.open(meko, pack, 'corrector', 'Correct answers that relied on withdrawn papers')
  const withdrawals = await space.all({ kind: 'withdrawal' })
  const gone = new Set(withdrawals.map((w) => String(w.metadata!.doi)))
  const findings = new Map((await space.all({ kind: 'finding' })).map((m) => [m.id, m]))
  const bad = new Set([...findings.values()].filter((m) => gone.has(String(m.metadata!.doi))).map((m) => m.id))
  const latest = new Map<string, Memory>()
  for (const a of await space.all({ kind: 'answer' })) {
    const q = String(a.metadata!.question)
    if (Number(a.metadata!.version) > Number(latest.get(q)?.metadata!.version ?? 0)) latest.set(q, a)
  }
  const lookups = bad.size ? await space.whoLookedUp(bad) : []
  const corrected = [], untouched: string[] = [], warnings: string[] = []
  for (const [q, answer] of latest) {
    const a = answer.metadata!, byAnalyst = answer.agent_id !== 'corrector'
    const recorded = used(answer).filter((id) => bad.has(id))
    // Two separate records must agree: what the Analyst says it used, and what Meko saw it look up.
    const seen = lookups.some((l) => l.conversation_id === a.conversation)
    if (recorded.length === 0) {
      untouched.push(q)
      // The Corrector reads every finding, so its own lookups prove nothing here.
      if (seen && byAnalyst) warnings.push(`${q}: looked up a withdrawn finding but says it did not use it`)
      continue
    }
    if (!seen && byAnalyst) warnings.push(`${q}: says it used a withdrawn finding, but Meko has no record of the lookup`)
    const lost = used(answer).filter((id) => !findings.has(id))
    if (lost.length) throw new Error(`Can't correct "${q}": ${lost.length} findings it used are no longer in memory`)
    const get = (id: string) => findings.get(id)!
    const keep = used(answer).filter((id) => !bad.has(id))
    const measure = a.measure as Measure, model = a.model as Model
    const before = pool(used(answer).map((id) => toStudy(get(id))), measure, model)!
    const after = pool(keep.map((id) => toStudy(get(id))), measure, model)
    const verdict = compare(before, after, measure)
    const names = recorded.map((id) => get(id).metadata!.study).join(' and ')
    const share = Math.round(100 * recorded.reduce((s, id) => s + (before.weights[String(get(id).metadata!.doi)] ?? 0), 0))
    const text = after ? plainAnswer(after, String(a.treatment), String(a.outcome), highRisk(keep.map(get))) : 'There is no evidence left to answer this.'
    const version = Number(a.version) + 1
    const why = `${VERDICT[verdict.status]} after removing ${names}, which was withdrawn and carried ${share}% of the weight. Before: ${figures(before)}. After: ${after ? figures(after) : 'nothing left'}.`
    // The reason is saved before the new answer. If we stop in between, the old answer is still the latest, and a rerun finishes the job.
    if (!(await space.all({ kind: 'correction', question: q, version })).length) {
      await space.remember(why, {
        kind: 'correction', question: q, version, verdict: verdict.status, share, replaces: answer.id, lookup_in_log: seen, by_analyst: byAnalyst,
        rule: await space.knowledge(RULE[verdict.status], 'Rule: '),
        withdrawals: withdrawals.filter((w) => recorded.some((id) => get(id).metadata!.doi === w.metadata!.doi)).map((w) => w.id),
      })
    }
    const { meko_agent_id, meko_conversation_id, meko_datapack_id, meko_user_id, ...carried } = a
    await space.remember(text, { ...carried, version, conversation: space.conversation, used: keep, ...(after ? numbers(after) : { estimate: null, low: null, high: null, trials: 0, weights: {} }) })
    await space.decide(`Does the answer to "${a.asked}" still stand?`, text, why,
      ['trace the withdrawn paper to its finding', 'find every answer that used it', "check that against Meko's own call log", 'work the answer out again', 'save the correction and the new answer'])
    corrected.push({ question: q, verdict: verdict.status, before: figures(before), after: after ? figures(after) : null, lookupConfirmed: seen })
  }
  if (!corrected.length && bad.size) await space.decide('Does any answer need correcting?', 'No', `${untouched.length} answers checked. None uses a withdrawn paper.`, ['trace the withdrawn papers', 'check every answer'])
  return { withdrawnFindings: bad.size, corrected, untouched, warnings }
}
