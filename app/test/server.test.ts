// Needs a running Meko. Drives the web server over HTTP as a visitor would, including badly.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { Meko } from '../src/meko.ts'
import { app } from '../src/server.ts'
import type { State } from '../src/state.ts'

const skip = process.env.MEKO_TOKEN ? false : 'MEKO_TOKEN is not set'
const made: string[] = []
let base = '', server: ReturnType<typeof app>
const post = (path: string, body: unknown = {}) => fetch(base + path, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })
const fresh = async () => { const r = await (await post('/api/spaces')).json() as { id: string; state: State }; made.push(r.id); return r }

before(async () => {
  if (skip) return
  server = app(new Meko(), { perMinute: 45 }).listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(async () => {
  if (skip) return
  server.close()
  const m = new Meko(), packs = await m.rest<{ datapack_id: string; datapack_name: string }[]>('/datapacks')
  const c = await m.tool<{ id: string }>('conversation_create', { agent_id: 'test', title: 'clean', session_id: `clean-${Date.now()}` })
  for (const p of packs) if (made.some((id) => p.datapack_name === `ss-${id}`)) await m.tool('datapack_delete', { datapack_id: p.datapack_id, conversation_id: c.id })
})

test('a visitor gets a private workspace, and two clicks at once never correct twice', { skip }, async () => {
  const a = await fresh(), b = await fresh()
  assert.notEqual(a.id, b.id)
  await Promise.all([post(`/api/spaces/${a.id}/next`), post(`/api/spaces/${a.id}/next`)])
  const s = (await (await fetch(`${base}/api/spaces/${a.id}`)).json() as { state: State }).state
  assert.equal(s.clock, '2021-07-27') // two steps, one after the other
  for (const x of s.answers) assert.equal(new Set(x.versions.map((v) => v.version)).size, x.versions.length)
  assert.deepEqual(s.answers.map((x) => x.versions.length), [2, 2, 1])
  const other = (await (await fetch(`${base}/api/spaces/${b.id}`)).json() as { state: State }).state
  assert.equal(other.clock, null, "one visitor's step must not touch another's workspace")
  const report = await fetch(`${base}/api/spaces/${a.id}/report`)
  assert.match(await report.text(), /Conclusion changed[\s\S]*El-Refaie/)
})

test('bad requests get a clear answer and never a crash', { skip }, async () => {
  const { id } = await fresh(), none = '00000000-0000-0000-0000-000000000000'
  const cases: [Promise<Response>, number][] = [
    [post(`/api/spaces/${id}/check`, { text: '' }), 422], [post(`/api/spaces/${id}/check`, { text: 'no links at all' }), 422], [post(`/api/spaces/${id}/check`, {}), 422],
    [post(`/api/spaces/${id}/check`, 'not json'), 400], [post(`/api/spaces/${id}/check`, '[1]'), 400], [post(`/api/spaces/${id}/check`, { text: 'x'.repeat(70_000) }), 413],
    [post(`/api/spaces/${id}/check`, { text: Array.from({ length: 41 }, (_, i) => `10.1234/a${i}`).join(' ') }), 422],
    [post(`/api/spaces/${none}/next`), 404], [fetch(`${base}/api/spaces/${none}`), 404], [fetch(`${base}/api/spaces/${none}/report`), 404], [fetch(`${base}/api/spaces/../../x`), 404], [post(`/api/spaces/${id}/drop`), 404],
    [fetch(`${base}/src/meko.ts`), 404], [fetch(`${base}/.env`), 404], [fetch(`${base}/%2e%2e/package.json`), 404], [fetch(base, { method: 'DELETE' }), 404],
  ]
  for (const [i, [reply, want]] of cases.entries()) {
    const r = await reply, text = await r.text()
    assert.equal(r.status, want, `case ${i}: ${text}`)
    assert.ok((JSON.parse(text) as { error: string }).error.length > 10); assert.doesNotMatch(text, /Meko|stack|at .*\.ts/)
  }
  assert.equal((await fetch(`${base}/api/spaces/${id}`)).status, 200)
})

test('the page and its files load with safe headers', { skip }, async () => {
  for (const f of ['', 'style.css', 'app.js', 'start.js', 'refs.js', 'report.js', 'fetch.js', 'icon.svg', 'sans.woff2', 'serif.woff2']) assert.equal((await fetch(`${base}/${f}`)).status, 200, f)
  assert.match((await fetch(base)).headers.get('content-security-policy') ?? '', /default-src 'self'/)
})

test('too many requests are slowed down', { skip }, async () => {
  const codes = await Promise.all(Array.from({ length: 50 }, () => post('/api/spaces/x/next').then((r) => r.status)))
  assert.ok(codes.includes(429))
})
