import test from 'node:test'
import assert from 'node:assert/strict'
import { patientFetch } from '../src/fetch.ts'
import { whyNot } from '../src/check.ts'
import { rowsOf } from '../src/source.ts'
import { checkRefs, cleanDoi, crossref, findRefs, verdictOn, withdrawalIn, type Update } from '../src/refs.ts'
import { loadCases, loadReadings, type Trial } from '../src/case.ts'
import { pool } from '../src/stats/pool.ts'
import type { Study } from '../src/stats/types.ts'
import { plainAnswer } from '../src/words.ts'
import { reportHtml } from '../src/report.ts'
import type { State } from '../src/state.ts'
import { FILES, siteFile } from '../src/site.ts'

const row = 'Fonseca et al. | Low risk | 168 | 12/53 | 25/115', good = { events1: 12, total1: 53, events2: 25, total2: 115 }
test('a correct reading passes', () => assert.equal(whyNot(row, good), null))
test('a wrong, swapped, impossible or fractional reading is refused', () => {
  for (const bad of [{ ...good, events1: 13 }, { events1: 25, total1: 115, events2: 12, total2: 53 }, { ...good, total2: 168 }, { ...good, events1: 60 }, { ...good, events2: 2.5 }, { ...good, events1: -1 }])
    assert.notEqual(whyNot(row, bad), null, JSON.stringify(bad))
})
test('a row without exactly two figures is refused', () => {
  assert.notEqual(whyNot('Fonseca | 12/53', good), null)
  assert.notEqual(whyNot(row + ' | 1/2', good), null)
})
test('table rows come out as plain text', () => assert.deepEqual(rowsOf('<tr><td>A &amp; B<sup>1</sup></td><td align="x">4/<italic>9</italic></td></tr>'), ['A & B 1 | 4/ 9']))

const update = (type: string, y: number, m: number, d: number): Update => ({ type, DOI: 'n', updated: { 'date-parts': [[y, m, d]] } })
test('a withdrawal counts from its own day, not before', () => {
  assert.equal(withdrawalIn([update('retraction', 2021, 7, 15)], '2021-07-14'), null)
  assert.equal(withdrawalIn([update('retraction', 2021, 7, 15)], '2021-07-15')?.on, '2021-07-15')
})
test('corrections and expressions of concern are not withdrawals', () => assert.equal(withdrawalIn([update('correction', 2020, 1, 1), update('expression_of_concern', 2020, 1, 1)]), null))
test('the earliest withdrawal is used', () => assert.equal(withdrawalIn([update('retraction', 2022, 1, 1), update('withdrawal', 2021, 1, 1)])?.on, '2021-01-01'))

test("a publisher's mislabelled entry doesn't override Retraction Watch", () => {
  // The real records for 10.1016/S0140-6736(20)31180-6, withdrawn on 5 June 2020.
  const real = [{ ...update('retraction', 2020, 6, 5), source: 'retraction-watch' }, { ...update('retraction', 2020, 5, 22), source: 'publisher' }]
  assert.equal(withdrawalIn(real)?.on, '2020-06-05')
  assert.equal(withdrawalIn([real[1]])?.on, '2020-05-22')
})

const doi = (text: string) => findRefs(text).flatMap((r) => ('doi' in r ? [r.doi] : []))
test('DOIs are found however people paste them', () => {
  for (const [text, want] of [
    ['See https://doi.org/10.1007/s00404-015-3767-1.', '10.1007/s00404-015-3767-1'], ['(doi:10.1002/uog.9093)', '10.1002/uog.9093'], ['**10.1002/UOG.9093**', '10.1002/uog.9093'],
    ['[1](https://doi.org/10.1002/uog.9093)', '10.1002/uog.9093'], ['10.1016/S0140-6736(20)31180-6', '10.1016/s0140-6736(20)31180-6'], ['(10.1016/S0140-6736(20)31180-6)', '10.1016/s0140-6736(20)31180-6'],
    ['https://doi.org/10.1056%2FNEJMoa067815', '10.1056/nejmoa067815'], ['https://doi.org/10.1002/uog.9093?utm_source=chatgpt.com', '10.1002/uog.9093'], ['“10.1002/uog.9093”', '10.1002/uog.9093'], ['<a href="https://doi.org/10.1002/uog.9093">x</a>', '10.1002/uog.9093'],
  ]) assert.deepEqual(doi(text), [want], text)
  assert.equal(cleanDoi('10.1/A).'), '10.1/a')
})
test('repeats count once, PubMed and PMC links are found, and plain text finds nothing', () => {
  assert.equal(findRefs('10.1002/uog.9093 and https://doi.org/10.1002/UOG.9093').length, 1)
  assert.deepEqual(findRefs('https://pubmed.ncbi.nlm.nih.gov/26298282/ PMID: 17671254, https://pmc.ncbi.nlm.nih.gov/articles/PMC5396280/'), [{ pmid: '26298282' }, { pmid: '17671254' }, { pmcid: 'PMC5396280' }])
  for (const t of ['', 'No sources here. Version 10.4/5 costs 10.50', '%E0%A4%A', '\u0000'.repeat(50)]) assert.deepEqual(findRefs(t), [])
})
test('a very long hostile text is handled quickly', () => {
  const start = performance.now()
  findRefs('10.1234/' + '('.repeat(20_000) + ')'.repeat(20_000)); findRefs('10.1234/a,'.repeat(5000)); findRefs('PMID '.repeat(10_000))
  assert.ok(performance.now() - start < 1500)
})

const page = (items: object[]) => new Response(JSON.stringify({ message: { items } }))
test('each source gets the right status, and shared lessons save a lookup', async () => {
  const asked: string[] = []
  const get = async (url: string) => { asked.push(decodeURIComponent(url)); const all = [{ DOI: '10.1/GONE', title: ['<i>Gone</i>'], 'updated-by': [update('retraction', 2021, 1, 2)] }, { DOI: '10.1/worry', title: ['W'], 'updated-by': [update('expression_of_concern', 2020, 1, 1)] }, { DOI: '10.1/fine', title: ['F'] }]
    const hit = all.find((x) => decodeURIComponent(url).endsWith(x.DOI.toLowerCase()))
    if (!hit) throw new Error('api.crossref.org: HTTP 404')
    return new Response(JSON.stringify({ message: hit })) }
  const refs = ['10.1/gone', '10.1/worry', '10.1/fine', '10.1/none', '10.1/known'].map((d) => ({ doi: d }))
  const out = await checkRefs(refs, get, async (d) => (d === '10.1/known' ? { on: '2020-02-02', notice: 'x', source: 'm' } : null))
  assert.deepEqual(out.map((s) => s.status), ['withdrawn', 'concern', 'clear', 'unknown', 'withdrawn'])
  assert.equal(out[0].title, 'Gone'); assert.equal(out[4].fromMemory, true)
  assert.ok(!asked.join().includes('known'))
  assert.match(verdictOn(out), /^2 of 5 papers.*have been withdrawn/); assert.match(verdictOn(out), /could not find 1 paper /)
})
test('a long list is asked for in groups', async () => {
  const urls: string[] = []
  const dois = Array.from({ length: 33 }, (_, i) => `10.1234/p${i}`)
  const out = await crossref(dois, async (url) => { urls.push(url); return page([...url.matchAll(/doi:([^,]+)/g)].map((m) => ({ DOI: decodeURIComponent(m[1]) }))) })
  assert.equal(urls.length, 2); assert.equal(out.size, 33)
})
test('a verdict never says an answer is right', () => {
  const s = (status: 'clear' | 'unknown' | 'concern') => [{ cited: 'a', doi: 'a', title: null, status }]
  assert.match(verdictOn(s('clear')), /does not mean the answer is right/); assert.match(verdictOn(s('unknown')), /could not find any/); assert.match(verdictOn(s('concern')), /raised concerns/)
})
test('a DOI with a comma is looked up on its own, and a missing one is left out', async () => {
  const out = await crossref(['10.1/a,b', '10.1/c,d'], async (url) => { if (url.includes('c%2Cd')) throw new Error('api.crossref.org: HTTP 404'); return new Response(JSON.stringify({ message: { DOI: '10.1/a,b', title: ['T'] } })) })
  assert.deepEqual([...out.keys()], ['10.1/a,b'])
})

const studies = (list: Trial[]): Study[] => list.map((t) => ({ id: t.doi, label: t.study, kind: 'binary', events1: t.key[0], total1: t.key[1], events2: t.key[2], total2: t.key[3] }))
test('our figures match the ones the papers printed', () => {
  const [twins, iv] = loadCases()
  const f = (c: typeof twins, keep: (t: Trial) => boolean) => { const p = pool(studies(c.trials.filter(keep)), c.measure, c.model)!; return [p.estimate, p.low, p.high].map((x) => x.toFixed(2)).join(' ') }
  assert.equal(f(twins, () => true), '0.69 0.51 0.93') // as printed in the review
  assert.equal(f(twins, (t) => !['El-Refaie', 'Cetingoz'].includes(t.study)), '0.80 0.49 1.30') // as worked out by the BMJ 2025 study
  assert.equal(f(iv, () => true), '0.49 0.28 0.86')
  assert.equal(f(iv, (t) => t.bias !== 'fraud'), '0.62 0.39 0.99')
  assert.equal(f(iv, (t) => t.bias === 'low'), '0.96 0.56 1.66')
  assert.equal((100 * pool(studies(twins.trials), 'RR', 'fixed-mh')!.weights['10.1007/s00404-015-3767-1']).toFixed(1), '70.4') // printed weight
})
test("the Reader's saved readings match the answer key for all 18 trials", () => {
  const readings = loadReadings(), trials = loadCases().flatMap((c) => c.trials)
  assert.equal(trials.length, 18)
  for (const t of trials) { const r = readings[t.doi]; assert.ok(r, t.study); assert.deepEqual([r.counts.events1, r.counts.total1, r.counts.events2, r.counts.total2], t.key, t.study); assert.equal(whyNot(r.row, r.counts), null) }
})
test('wording: no clear difference when the interval crosses 1, and a caution when trials are weak', () => {
  const p = { estimate: 0.9, low: 0.5, high: 1.4, p: 0.6, studies: 4, q: 0, i2: 0, tau2: 0, weights: {} }
  assert.match(plainAnswer(p, 'x', 'deaths'), /do not show a clear difference in deaths/)
  assert.match(plainAnswer({ ...p, estimate: 1.5, low: 1.1, high: 2 }, 'x', 'deaths'), /50% more deaths/)
  assert.match(plainAnswer(p, 'x', 'deaths', 1), /1 of them is at high risk/)
})
test('a busy service is tried again, a missing page is not', async (t) => {
  let calls = 0
  const answers = [500, 429, 200]
  t.mock.method(globalThis, 'fetch', async () => new Response('ok', { status: answers[calls++] }))
  assert.equal(await (await patientFetch('https://example.org/a', 1)).text(), 'ok')
  assert.equal(calls, 3)
  calls = 0; answers.splice(0, 3, 404, 200)
  await assert.rejects(patientFetch('https://example.org/a', 1), /example.org: HTTP 404/)
  assert.equal(calls, 1)
})
test('nothing hostile can run in the audit report', () => {
  const bad = '<script>alert(1)</script>"\'&'
  const s: State = { clock: null, allClear: null, answers: [], checks: [], papers: 0, lessons: 0, decisions: [{ n: 1, agent: bad, at: bad, input: bad, output: bad, reasoning: bad, plan: [bad], lookups: [] }] }
  assert.ok(!reportHtml(s).includes('<script')); assert.ok(reportHtml(s).includes('&#60;script'))
})
test('the site serves its own files as plain JavaScript, and nothing else', async () => {
  for (const name of Object.keys(FILES)) assert.ok((await siteFile(name, 'live'))!.data.length > 100, name)
  const js = String((await siteFile('app.js', 'live'))!.data)
  assert.ok(!/\.ts'/.test(js)); assert.ok(js.includes("from './refs.js'"))
  for (const name of ['../package.json', 'package.json', 'src/meko.ts', '__proto__', 'constructor']) assert.equal(await siteFile(name, 'live'), null, name)
  assert.match(String((await siteFile('', 'recorded'))!.data), /data-mode="recorded"/)
})
