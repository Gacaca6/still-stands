/** The language model. By default a small one on this computer through Ollama, so no key or account is needed. */
const URL_ = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'
export const MODEL = process.env.MODEL ?? 'qwen2.5:1.5b'

export async function askJson<T>(prompt: string, schema: object, attempt = 1): Promise<T> {
  const reply = await fetch(`${URL_}/api/chat`, {
    method: 'POST',
    body: JSON.stringify({
      model: MODEL, stream: false, format: schema, keep_alive: '1m', options: { temperature: attempt === 1 ? 0 : 0.5, seed: attempt, num_ctx: 1024 },
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(90_000),
  })
  if (!reply.ok) throw new Error(`Model ${MODEL}: HTTP ${reply.status} ${(await reply.text()).slice(0, 200)}`)
  return JSON.parse(((await reply.json()) as { message: { content: string } }).message.content) as T
}
