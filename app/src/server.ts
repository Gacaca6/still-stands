import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { Meko } from './meko.ts'
import { Space, NoSuchSpace } from './space.ts'
import { setup } from './setup.ts'
import { watcher } from './agents/watcher.ts'
import { corrector } from './agents/corrector.ts'
import { checker, NothingToCheck } from './agents/checker.ts'
import { readState } from './state.ts'
import { reportHtml } from './report.ts'
import { siteFile } from './site.ts'

const MAX_BODY = 60_000, KEEP_HOURS = 24, MAX_SPACES = 60
const packOf = (id: string) => `ss-${id}`
class Refused extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status } }

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) { size += part.length; if (size > MAX_BODY) throw new Refused(413, 'That text is too long. Paste up to about 50,000 characters.'); parts.push(part) }
  if (!size) return {}
  try { const v = JSON.parse(Buffer.concat(parts).toString()); if (v && typeof v === 'object' && !Array.isArray(v)) return v } catch { /* refused below */ }
  throw new Refused(400, 'The request was not valid.')
}

export function app(meko: Meko, options: { perMinute?: number } = {}) {
  const busy = new Map<string, Promise<unknown>>(), hits = new Map<string, number[]>()
  /** One change at a time per workspace, so two clicks can't correct the same answer twice. */
  const inTurn = <T>(id: string, job: () => Promise<T>): Promise<T> => {
    const run = (busy.get(id) ?? Promise.resolve()).catch(() => {}).then(job)
    busy.set(id, run)
    void run.catch(() => {}).finally(() => { if (busy.get(id) === run) busy.delete(id) })
    return run
  }
  const limit = (req: IncomingMessage) => {
    const who = req.socket.remoteAddress ?? '', now = Date.now(), recent = (hits.get(who) ?? []).filter((t) => now - t < 60_000)
    if (recent.length >= (options.perMinute ?? 40)) throw new Refused(429, 'Too many requests. Wait a minute and try again.')
    hits.set(who, [...recent, now])
    if (hits.size > 5000) hits.clear()
  }
  /** Workspaces are private and short-lived: gone after a day, or sooner if there are too many. */
  const tidy = async () => {
    const mine = (await meko.rest<{ datapack_id: string; datapack_name: string; created_at: string }[]>('/datapacks')).filter((p) => /^ss-[0-9a-f-]{36}$/.test(p.datapack_name)).sort((a, b) => b.created_at.localeCompare(a.created_at))
    const old = mine.filter((p, i) => i >= MAX_SPACES || Date.now() - Date.parse(p.created_at) > KEEP_HOURS * 3_600_000)
    if (!old.length) return
    const c = await meko.tool<{ id: string }>('conversation_create', { agent_id: 'setup', title: 'Tidy up', session_id: `tidy-${randomUUID()}` })
    for (const p of old) await meko.tool('datapack_delete', { datapack_id: p.datapack_id, conversation_id: c.id })
  }

  async function api(req: IncomingMessage, path: string[]): Promise<unknown> {
    const [, , id, action] = path, change = req.method === 'POST'
    if (change) limit(req)
    if (change && !id) {
      await tidy()
      const fresh = randomUUID()
      await inTurn(fresh, () => setup(meko, packOf(fresh)))
      return { id: fresh, state: await readState(meko, packOf(fresh)) }
    }
    if (!id || !/^[0-9a-f-]{36}$/.test(id)) throw new Refused(404, 'There is no such workspace.')
    const pack = packOf(id)
    if (!change && !action) return { id, state: await readState(meko, pack) }
    if (change && (action === 'next' || action === 'check')) {
      const input = await body(req)
      return inTurn(id, async () => {
        await Space.existing(meko, pack)
        if (action === 'check') await checker(meko, pack, String(input.text ?? ''))
        else {
          await watcher(meko, pack, { next: true })
          await corrector(meko, pack)
          const space = await Space.open(meko, pack, 'auditor', 'Save the audit report')
          await space.keep('audit-report.html', 'text/html', reportHtml(await readState(meko, pack)))
        }
        return { id, state: await readState(meko, pack) }
      })
    }
    throw new Refused(404, 'There is nothing here.')
  }

  const send = (res: ServerResponse, status: number, type: string, data: string | Buffer) => {
    res.writeHead(status, {
      'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; connect-src 'self' https://api.crossref.org https://www.ebi.ac.uk; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    })
    res.end(data)
  }
  return createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname.split('/')
    try {
      if (path[1] === 'api') {
        const id = path[3]
        if (req.method === 'GET' && path[4] === 'report') {
          if (!/^[0-9a-f-]{36}$/.test(id ?? '')) throw new Refused(404, 'There is no such workspace.')
          return send(res, 200, 'text/html; charset=utf-8', reportHtml(await readState(meko, packOf(id))))
        }
        return send(res, 200, 'application/json', JSON.stringify(await api(req, path.slice(1))))
      }
      const file = req.method === 'GET' ? await siteFile(path.slice(1).join('/'), 'live') : null
      if (!file) throw new Refused(404, 'There is nothing here.')
      return send(res, 200, file.type, file.data)
    } catch (e) {
      const known = e instanceof Refused ? e.status : e instanceof NothingToCheck ? 422 : e instanceof NoSuchSpace ? 404 : 500
      if (known === 500) console.error(new Date().toISOString(), req.method, path[1], (e as Error).stack)
      const text = e instanceof NoSuchSpace ? 'This workspace has expired. Start again to get a new one.' : known === 500 ? 'Something went wrong on our side. Your workspace is safe. Please try again.' : (e as Error).message
      send(res, known, 'application/json', JSON.stringify({ error: text }))
    }
  })
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 8080)
  app(new Meko()).listen(port, process.env.HOST ?? '127.0.0.1', () => console.log(`Still Stands is ready: http://localhost:${port}`))
}
