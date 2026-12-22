/** A small client for Meko: its agent tools over MCP, and its call log over REST. */
export interface Memory { id: string; memory: string; score?: number; agent_id?: string; metadata: Record<string, unknown> | null }
export interface Call {
  id: number; at: string; tool: string; agent_id: string; ok: boolean; conversation_id: string
  steps: { step: string; n: number; ids?: string[] | null }[]
}

export class Meko {
  private n = 0
  readonly url: string
  private readonly token: string
  constructor(url = process.env.MEKO_URL ?? 'http://127.0.0.1:7777', token = process.env.MEKO_TOKEN ?? '') {
    if (!token) throw new Error('MEKO_TOKEN is not set. Run tools/with-meko.sh, or set it to the output of `meko token`.')
    this.url = url
    this.token = token
  }

  async tool<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const reply = await fetch(`${this.url}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.n, method: 'tools/call', params: { name, arguments: args } }),
      signal: AbortSignal.timeout(30_000),
    })
    if (!reply.ok) throw new Error(`Meko ${name}: HTTP ${reply.status}`)
    const body = await reply.json() as { error?: { message: string }; result?: { isError?: boolean; content: { text: string }[] } }
    if (body.error) throw new Error(`Meko ${name}: ${body.error.message}`)
    const text = body.result?.content?.[0]?.text ?? ''
    if (body.result?.isError || text.startsWith('Error:')) throw new Error(`Meko ${name}: ${text}`)
    const value = JSON.parse(text)
    // Meko reports many failures as an ordinary reply, so they must be checked for here.
    if (value && typeof value === 'object' && 'error' in value) throw new Error(`Meko ${name}: ${value.error}. ${value.detail ?? ''}`)
    return value as T
  }

  async rest<T>(path: string): Promise<T> {
    const reply = await fetch(`${this.url}/api/v1${path}`, { headers: { authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(30_000) })
    if (!reply.ok) throw new Error(`Meko ${path}: HTTP ${reply.status}`)
    return ((await reply.json()) as { data: T }).data
  }
}
