// Needs a running Meko: bash start.sh test. Uses scratch datapacks and deletes them.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { Meko } from '../src/meko.ts'
import { Space } from '../src/space.ts'
import { loadCases } from '../src/case.ts'
import { setup } from '../src/setup.ts'
import { analyst } from '../src/agents/analyst.ts'
import { checker } from '../src/agents/checker.ts'
import { corrector } from '../src/agents/corrector.ts'
import { watcher, type Lookup } from '../src/agents/watcher.ts'
import { readState } from '../src/state.ts'

const skip = process.env.MEKO_TOKEN ? false : 'MEKO_TOKEN is not set'
const pack = `test-${Date.now()}`, limits = `${pack}-limits`, holes = `${pack}-holes`
const opened: Space[] = []
const open = async (name: string, agent: string) => { const s = await Space.open(new Meko(), name, agent, 'test'); opened.push(s); return s }
after(async () => { for (const id of new Set(opened.map((s) => s.id))) await opened[0].meko.tool('datapack_delete', { datapack_id: id, conversation_id: opened[0].conversation }) })

test('the full list finds every match, even where search quietly drops them', { skip }, async () => {
  const s = await open(limits, 'reader')
  for (let i = 0; i < 70; i++) await s.remember(`Zebra ${i} painted a blue accordion near harbour ${i * 7}.`, { kind: 'odd', n: i })
  await s.remember('Something else', { kind: 'other' })
  assert.equal((await s.find('deaths in each trial', { kind: 'odd' })).length, 0)
  assert.equal((await s.all({ kind: 'odd' })).length, 70)
  for (let i = 0; i < 105; i += 15) await Promise.all(Array.from({ length: 15 }, () => Space.open(s.meko, limits, 'reader', 'busy')))
  assert.ok((await s.conversations()).length >= 106)
  await assert.rejects(s.find('zebra painted a blue accordion near harbour', { kind: 'odd' }, 5), /some may be missing/)
})

test('the Analyst refuses to answer when a trial is missing', { skip }, async () => {
  const s = await open(holes, 'reader'), [twins] = loadCases()
  for (const t of twins.trials.slice(1)) await s.remember(`${t.study}: births before 33 weeks with vaginal progesterone`, { kind: 'finding', case: 'twins', doi: t.doi, study: t.study, bias: t.bias, events1: t.key[0], total1: t.key[1], events2: t.key[2], total2: t.key[3] })
  await assert.rejects(analyst(s.meko, holes, twins, twins.questions[0]), /no finding for Fonseca/)
})

const events: Record<string, [number, number, number]> = { '10.21203/rs.3.rs-100956/v1': [2021, 7, 15], '10.1007/s00404-015-3767-1': [2021, 7, 27], '10.1007/s00404-009-1351-2': [2024, 7, 24] }
const lookup: Lookup = async (dois) => new Map(dois.map((doi) => [doi, { doi, authors: [], title: doi, updates: events[doi] ? [{ type: 'retraction', DOI: '10.9/notice', updated: { 'date-parts': [events[doi]] } }] : [] }]))
const TWINS = 'twins/all', ALL = 'ivermectin/all', LOW = 'ivermectin/low-risk'

test('the whole story: three withdrawals, one at a time', { skip }, async () => {
  const meko = new Meko()
  await open(pack, 'setup')
  await setup(meko, pack)
  await setup(meko, pack) // a second run must change nothing
  const s0 = await readState(meko, pack)
  assert.deepEqual(s0.answers.map((a) => [a.question, a.versions.length, a.corrections.length]), [[TWINS, 1, 0], [ALL, 1, 0], [LOW, 1, 0]])
  assert.deepEqual([s0.clock, s0.papers, s0.lessons], [null, 18, 5])
  assert.match(s0.answers[0].versions[0].text, /31% fewer births before 33 weeks/)
  assert.deepEqual((await corrector(meko, pack)).corrected, [])

  const step = async () => { const w = await watcher(meko, pack, { next: true, lookup }); return { w, c: await corrector(meko, pack) } }
  const one = await step()
  assert.deepEqual(one.w.withdrawn.map((x) => x.study), ['Elgazzar'])
  assert.deepEqual(one.c.corrected.map((x) => [x.question, x.verdict, x.after, x.lookupConfirmed]), [[ALL, 'stands', 'risk ratio 0.62, 95% interval 0.39 to 0.99, 11 trials', true]])
  assert.deepEqual([one.c.untouched.sort(), one.c.warnings], [[LOW, TWINS], []])
  const again = await corrector(meko, pack)
  assert.deepEqual([again.corrected, again.warnings], [[], []])

  // Stop the Corrector just before it saves the new answer. A rerun must finish, with one correction and no duplicates.
  await watcher(meko, pack, { next: true, lookup })
  class Failing extends Meko {
    override tool<T>(name: string, args: Record<string, unknown>): Promise<T> {
      if (name === 'memory_add' && (args.metadata as { kind: string }).kind === 'answer') throw new Error('power cut')
      return super.tool<T>(name, args)
    }
  }
  await assert.rejects(corrector(new Failing(), pack), /power cut/)
  const two = await corrector(meko, pack)
  assert.deepEqual(two.corrected.map((x) => [x.question, x.verdict, x.after]), [[TWINS, 'changed', 'risk ratio 0.77, 95% interval 0.48 to 1.24, 5 trials']])

  const three = await step()
  assert.deepEqual(three.w.withdrawn.map((x) => x.study), ['Cetingoz'])
  assert.deepEqual(three.c.corrected.map((x) => [x.question, x.verdict, x.after]), [[TWINS, 'stands', 'risk ratio 0.80, 95% interval 0.49 to 1.30, 4 trials']])
  assert.deepEqual(three.c.warnings, [])
  assert.deepEqual((await step()).w.withdrawn, [])

  const s = await readState(meko, pack), twins = s.answers[0]
  assert.deepEqual(twins.versions.map((v) => v.version), [1, 2, 3])
  assert.deepEqual(twins.corrections.map((c) => [c.version, c.verdict, c.withdrawals[0].study]), [[2, 'changed', 'El-Refaie'], [3, 'stands', 'Cetingoz']])
  assert.match(twins.corrections[0].rule ?? '', /counts as changed/); assert.match(twins.corrections[1].rule ?? '', /still holds/)
  assert.equal(twins.corrections[0].share, 70)
  assert.equal(twins.evidence.filter((e) => e.withdrawn).length, 2) // withdrawn findings are kept, not deleted
  assert.equal(s.clock, '2024-07-24'); assert.ok(s.allClear); assert.equal(s.lessons, 8)
  assert.deepEqual(s.decisions.filter((d) => !d.reasoning || !d.plan.length), [])
  assert.equal(s.decisions.filter((d) => d.agent === 'reader').length, 19)
  assert.ok(s.decisions.some((d) => d.output === 'Not saved' && /9\/13/.test(d.reasoning)), 'the refused reading stays in the trail'); assert.equal(s.decisions.filter((d) => d.agent === 'analyst').length, 3)
  assert.ok(s.decisions.length >= 25, `only ${s.decisions.length}: ${s.decisions.map((d) => d.agent)}`)
  assert.ok(s.decisions.some((d) => d.agent === 'analyst' && d.lookups.some((l) => l.found === 12)), 'the trace shows what the Analyst looked up')
})

test('a pasted answer: a lesson shared by the Watcher is used before any lookup', { skip }, async () => {
  const asked: string[] = []
  const get = async (url: string) => { asked.push(url); return new Response(JSON.stringify({ message: { DOI: '10.1002/uog.9093', title: ['PREDICT'] } })) }
  const out = await checker(new Meko(), pack, 'It works (https://doi.org/10.1007/s00404-015-3767-1, https://doi.org/10.1002/uog.9093).', get)
  assert.deepEqual(out.sources.map((s) => [s.status, !!s.fromMemory, s.on ?? null]), [['withdrawn', true, '2021-07-27'], ['clear', false, null]])
  assert.equal(out.sources[0].title, '10.1007/s00404-015-3767-1') // the title the Watcher saved with the lesson
  assert.ok(!asked.join().includes('3767'))
  await assert.rejects(checker(new Meko(), pack, 'no links', get), /found no papers/)
  assert.equal((await readState(new Meko(), pack)).checks.length, 1)
})
