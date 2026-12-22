import { randomUUID } from 'node:crypto'
import type { Meko, Memory, Call } from './meko.ts'

export class NoSuchSpace extends Error {}

// A saved memory never changes here, so each is fetched once.
const seen = new Map<string, Memory>()

/** The one thing the agents share: a Meko datapack. Each agent opens it by name and keeps nothing of its own. */
export class Space {
  readonly meko: Meko
  readonly id: string
  readonly agent: string
  readonly conversation: string
  private constructor(meko: Meko, id: string, agent: string, conversation: string) {
    this.meko = meko; this.id = id; this.agent = agent; this.conversation = conversation
  }

  static async open(meko: Meko, name: string, agent: string, title: string): Promise<Space> {
    const packs = await meko.rest<{ datapack_id: string; datapack_name: string }[]>('/datapacks')
    let id = packs.find((p) => p.datapack_name === name)?.datapack_id
    if (!id) {
      const setup = await meko.tool<{ id: string }>('conversation_create', { agent_id: agent, title: `Create ${name}`, session_id: `${agent}-${randomUUID()}` })
      id = (await meko.tool<{ datapack_id: string }>('datapack_create', { name, conversation_id: setup.id })).datapack_id
    }
    const conv = await meko.tool<{ id: string }>('conversation_create', { datapack_id: id, agent_id: agent, title, session_id: `${agent}-${randomUUID()}` })
    return new Space(meko, id, agent, conv.id)
  }

  /** Opens a datapack to read it, without starting a conversation. */
  static async existing(meko: Meko, name: string): Promise<Space> {
    const pack = (await meko.rest<{ datapack_id: string; datapack_name: string }[]>('/datapacks')).find((p) => p.datapack_name === name)
    if (!pack) throw new NoSuchSpace(name)
    const root = await meko.tool<{ id: string }>('conversation_create', { agent_id: 'viewer', title: 'Read the page', session_id: `viewer-${randomUUID()}` })
    return new Space(meko, pack.datapack_id, 'viewer', root.id)
  }

  private get base() { return { datapack_id: this.id, conversation_id: this.conversation, agent_id: this.agent } }

  async remember(text: string, metadata: Record<string, unknown>): Promise<string> {
    const saved = await this.meko.tool<{ results: Memory[] }>('memory_add', { ...this.base, text, metadata })
    if (saved.results.length !== 1) throw new Error(`Meko saved ${saved.results.length} memories, expected 1: ${text.slice(0, 80)}`)
    return saved.results[0].id
  }

  /** Meko's own search, by meaning. It can leave memories out, so the caller must check for what it needs. */
  async find(query: string, filters: Record<string, unknown>, limit = 100): Promise<Memory[]> {
    const { results } = await this.meko.tool<{ results: Memory[] }>('memory_search', { ...this.base, query, filters, limit })
    // A full page may have been cut short, and a missed finding would mean a missed correction.
    if (results.length >= limit) throw new Error(`Meko returned a full page of ${limit} for ${JSON.stringify(filters)}; some may be missing`)
    return results
  }

  /**
   * Every memory whose details match, whatever its wording. Meko's search drops memories that are unlike the query
   * without saying so, which is right for answering and wrong for corrections: a missed memory is a missed correction.
   */
  async all(match: Record<string, unknown>): Promise<Memory[]> {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const ids = new Set<string>()
      let total = 0
      for (let page = 1, pages = 1; page <= pages; page++) {
        const list = await this.meko.rest<{ memories: { id: string }[]; total: number; total_pages: number }>(`/memories?datapack_id=${this.id}&page=${page}&page_size=100`)
        list.memories.forEach((m) => ids.add(m.id))
        total = list.total; pages = list.total_pages
      }
      // Another agent may save while we page through, which shifts the pages. Then read the list again.
      if (ids.size !== total) continue
      if (seen.size > 20_000) seen.clear()
      const unread = [...ids].filter((id) => !seen.has(id))
      for (let i = 0; i < unread.length; i += 8) {
        await Promise.all(unread.slice(i, i + 8).map(async (id) => {
          seen.set(id, await this.meko.tool<Memory>('memory_get_by_id', { ...this.base, memory_id: id }))
        }))
      }
      return [...ids].map((id) => seen.get(id)!).filter((m) => Object.entries(match).every(([k, v]) => m.metadata?.[k] === v))
    }
    throw new Error('The shared memory kept changing while it was being read. Try again.')
  }

  /** Saves a lesson and promotes it to the datapack's collective memory, where any agent's knowledge search finds it. */
  async teach(text: string): Promise<void> {
    const id = await this.remember(text, { kind: 'lesson' })
    const done = await this.meko.tool<{ inserted_ids: string[] }>('memory_promote', { ...this.base, memory_ids: [id] })
    if (!done.inserted_ids.includes(id)) throw new Error('Meko did not promote the lesson')
  }

  /** The best shared lesson or rule for a query that starts with `prefix` and holds `must`, without the prefix. */
  async knowledge(query: string, prefix: string, must = ''): Promise<string | null> {
    const { results } = await this.meko.tool<{ results: { chunk_text: string }[] }>('knowledgebase_search', { ...this.base, query: prefix + query, limit: 20 })
    return results.find((x) => x.chunk_text.startsWith(prefix) && x.chunk_text.includes(must))?.chunk_text.slice(prefix.length) ?? null
  }

  /** Keeps a file in the datapack. The same bytes are kept once. */
  async keep(filename: string, type: string, text: string): Promise<string> {
    return (await this.meko.tool<{ content_hash: string }>('artifact_put', { ...this.base, filename, content_type: type, content_base64: Buffer.from(text).toString('base64') })).content_hash
  }

  /** Records one decision: what was asked, what was decided, why, and the steps taken. */
  decide(input: string, output: string, reasoning: string, plan: string[]) {
    return this.meko.tool('conversation_add_message', { ...this.base, input, output, reasoning, plan })
  }

  /** Every conversation in the datapack, newest first. Meko gives them a page at a time. */
  async conversations(): Promise<{ id: string; agent_id: string }[]> {
    const found = new Map<string, { id: string; agent_id: string }>()
    for (let offset = 0; ; offset += 100) {
      const page = await this.meko.rest<{ conversations: { id: string; agent_id: string }[]; has_more: boolean }>(`/datapacks/${this.id}/conversations?limit=100&offset=${offset}`)
      for (const c of page.conversations) found.set(c.id, c)
      if (!page.has_more) return [...found.values()]
    }
  }

  /** Every search in Meko's own call log that returned one of these memories. */
  async whoLookedUp(ids: ReadonlySet<string>): Promise<Call[]> {
    const found: Call[] = []
    let before = ''
    for (;;) {
      const page = await this.meko.rest<{ calls: Call[]; more: boolean }>(`/calls?datapack=${this.id}&tool=memory_search&limit=200${before}`)
      found.push(...page.calls.filter((c) => c.steps?.some((s) => s.ids?.some((id) => ids.has(id)))))
      if (!page.more || page.calls.length === 0) return found
      before = `&before=${page.calls.at(-1)!.id}`
    }
  }
}
