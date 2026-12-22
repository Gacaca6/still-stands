/** Fetches from a public service, waiting and trying again when it is busy or briefly broken. */
export async function patientFetch(url: string, wait = 2000, tries = 5): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let problem: string
    try {
      const reply = await fetch(url, { signal: AbortSignal.timeout(20_000) })
      if (reply.ok) return reply
      problem = `HTTP ${reply.status}`
      if (reply.status !== 429 && reply.status < 500) attempt = tries
    } catch (e) { problem = (e as Error).message }
    if (attempt >= tries) throw new Error(`${new URL(url).host}: ${problem}`)
    await new Promise((r) => setTimeout(r, attempt * wait))
  }
}
