import type { Meko, Memory } from './meko.ts'
import { Space } from './space.ts'
import type { Source } from './refs.ts'

export interface Evidence { study: string; doi: string; events1: number; total1: number; events2: number; total2: number; bias: string; quote: string; readFrom: string; readWhere: string; model: string; withdrawn: { on: string; notice: string } | null }
export interface Version { version: number; text: string; estimate: number | null; low: number | null; high: number | null; trials: number; at: string; weights: Record<string, number>; used: string[] }
export interface Correction { version: number; verdict: 'stands' | 'changed' | 'nothing-left'; why: string; rule: string | null; share: number; lookupInLog: boolean; byAnalyst: boolean; withdrawals: { study: string; doi: string; on: string; notice: string }[] }
export interface Answer { question: string; asked: string; treatment: string; outcome: string; note: string; source: { doi: string; title: string; year: number }; versions: Version[]; corrections: Correction[]; evidence: Evidence[] }
export interface Decision { n: number; agent: string; at: string; input: string; output: string; reasoning: string; plan: string[]; lookups: { tool: string; found: number }[] }
export interface Check { at: string; text: string; verdict: string; sources: Source[] }
export interface State { clock: string | null; allClear: string | null; answers: Answer[]; decisions: Decision[]; checks: Check[]; papers: number; lessons: number; reportHash?: string }

interface Turn { input: string; output: string; reasoning: string; plan: unknown; started_at: string; calls?: { tool: string; memory_n?: number; kb_n?: number; steps?: { n: number }[] }[] }
const planOf = (p: unknown): string[] => (Array.isArray(p) ? p.map(String) : typeof p === 'string' && p ? (() => { try { return planOf(JSON.parse(p)) } catch { return [p] } })() : [])

/** Everything the page and the audit report show. All of it is read back from Meko; nothing is kept elsewhere. */
export async function readState(meko: Meko, pack: string): Promise<State> {
  const space = await Space.existing(meko, pack)
  const [memories, conversations, promoted] = await Promise.all([
    space.all({}),
    space.conversations(),
    meko.rest<{ total: number }>(`/promoted-memories?datapack_id=${space.id}&page=1&page_size=1`),
  ])
  const kind = (k: string) => memories.filter((m) => m.metadata?.kind === k)
  const d = (m: Memory) => m.metadata as Record<string, never>
  const threads = await Promise.all(conversations.map(async (c) => {
    const { conversation: { thread, messages } } = await meko.rest<{ conversation: { thread: Turn[]; messages: number } }>(`/datapacks/${space.id}/conversations/${c.id}`)
    // An audit trail with a hole in it is worse than none, so a short reply is an error.
    if (thread.length !== messages) throw new Error(`Meko returned ${thread.length} of ${messages} decisions for ${c.id}`)
    return { agent: c.agent_id, turns: thread }
  }))
  const decisions = threads.flatMap(({ agent, turns }) => turns.map((t) => ({
    n: 0, agent, at: t.started_at, input: t.input, output: t.output, reasoning: t.reasoning ?? '', plan: planOf(t.plan),
    lookups: (t.calls ?? []).filter((c) => /search/.test(c.tool)).map((c) => ({ tool: c.tool, found: c.steps?.reduce((s, x) => Math.max(s, x.n ?? 0), 0) ?? 0 })),
  }))).sort((a, b) => a.at.localeCompare(b.at)).map((x, i) => ({ ...x, n: i + 1 }))
  const gone = new Map(kind('withdrawal').map((w) => [w.id, d(w)]))
  const goneDoi = new Map([...gone.values()].map((w) => [String(w.doi), { on: String(w.on), notice: String(w.notice) }]))
  const findings = new Map(kind('finding').map((m) => [m.id, d(m)]))
  const byQuestion = Map.groupBy(kind('answer'), (m) => String(d(m).question))
  const answers = [...byQuestion].map(([question, list]): Answer => {
    const versions = list.sort((a, b) => Number(d(a).version) - Number(d(b).version)), first = d(versions[0])
    return {
      question, asked: first.asked, treatment: first.treatment, outcome: first.outcome, note: first.note,
      source: { doi: first.source_doi, title: first.source_title, year: first.source_year },
      versions: versions.map((m) => ({ version: d(m).version, text: m.memory, estimate: d(m).estimate, low: d(m).low, high: d(m).high, trials: d(m).trials, weights: d(m).weights, used: (d(m).used as string[]).map((id) => String(findings.get(id)?.doi)), at: (m as Memory & { created_at: string }).created_at })),
      corrections: kind('correction').filter((c) => d(c).question === question).sort((a, b) => Number(d(a).version) - Number(d(b).version)).map((c) => ({
        version: d(c).version, verdict: d(c).verdict, why: c.memory, rule: d(c).rule, share: d(c).share, lookupInLog: d(c).lookup_in_log, byAnalyst: d(c).by_analyst,
        withdrawals: (d(c).withdrawals as string[]).map((id) => { const w = gone.get(id)!; return { study: w.study, doi: w.doi, on: w.on, notice: w.notice } }),
      })),
      evidence: (first.used as string[]).map((id) => { const f = findings.get(id)!; return {
        study: f.study, doi: f.doi, events1: f.events1, total1: f.total1, events2: f.events2, total2: f.total2, bias: f.bias, quote: f.quote,
        readFrom: f.read_from, readWhere: f.read_where, model: f.model, withdrawn: goneDoi.get(String(f.doi)) ?? null,
      } }),
    }
  }).sort((a, b) => ORDER.indexOf(a.question) - ORDER.indexOf(b.question))
  const clear = kind('allclear').map((m) => String(d(m).on)).sort().at(-1) ?? null
  return {
    clock: [...gone.values()].map((w) => String(w.on)).sort().at(-1) ?? null, allClear: clear, answers, decisions,
    checks: kind('check').map((m) => ({ at: (m as Memory & { created_at: string }).created_at, text: d(m).text, verdict: m.memory, sources: d(m).sources })),
    papers: new Set([...findings.values()].map((f) => f.doi)).size, lessons: promoted.total,
  }
}
const ORDER = ['twins/all', 'ivermectin/all', 'ivermectin/low-risk']
