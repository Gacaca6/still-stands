/** Finds the papers a piece of text cites, and asks the official records about them. Runs in Node and in the browser. */
export type Ref = { doi: string } | { pmid: string } | { pmcid: string }
export interface Update { type: string; DOI: string; source?: string; updated: { 'date-parts': number[][] } }
export interface Notice { notice: string; on: string; source: string }
export interface Record_ { doi: string; title: string; updates: Update[]; authors: string[] }
export interface Source {
  cited: string; doi: string | null; title: string | null
  status: 'withdrawn' | 'concern' | 'clear' | 'unknown' | 'mismatch'
  on?: string; notice?: string; fromMemory?: boolean; byTitle?: boolean; wrongLink?: string
}
export type Fetch = (url: string) => Promise<Response>
export type Known = (doi: string) => Promise<(Notice & { title?: string }) | null>

export const cleanDoi = (text: string) => {
  let doi = text.toLowerCase().replace(/[.,;:'"\u201d\u2019*_>\]}]+$/, '')
  // A bracket at the end belongs to the sentence unless the DOI opened it, as in 10.1016/s0140-6736(20)31180-6.
  while (doi.endsWith(')') && (doi.match(/\(/g)?.length ?? 0) < (doi.match(/\)/g)?.length ?? 0)) doi = doi.slice(0, -1).replace(/[.,;:]+$/, '')
  return doi
}

export function findRefs(text: string): Ref[] {
  let decoded = text
  try { decoded = text.replace(/%2F/gi, '/') } catch { /* keep the text as it is */ }
  const found = new Map<string, Ref>()
  for (const m of decoded.matchAll(/\b10\.\d{4,9}\/[^\s"<>|\\^`{}[\]]+/g)) {
    const doi = cleanDoi(m[0].replace(/[?#].*$/, ''))
    if (/^10\.\d{4,9}\/.+/.test(doi)) found.set(doi, { doi })
  }
  for (const m of decoded.matchAll(/(?:pubmed\.ncbi\.nlm\.nih\.gov\/|ncbi\.nlm\.nih\.gov\/pubmed\/|\bPMID:?\s*)(\d{4,9})\b/gi)) found.set(`pmid${m[1]}`, { pmid: m[1] })
  for (const m of decoded.matchAll(/\bPMC(\d{4,9})\b/gi)) found.set(`pmc${m[1]}`, { pmcid: `PMC${m[1]}` })
  return [...found.values()]
}

/** The first official withdrawal on or before a day. Corrections and expressions of concern are not withdrawals. */
export function withdrawalIn(updates: Update[], asOf = '9999'): Notice | null {
  return firstOf(updates, ['retraction', 'withdrawal', 'removal'], asOf)
}
/** Publishers sometimes file a wrong date or label, so an entry curated by Retraction Watch is preferred where there is one. */
function firstOf(all: Update[], types: string[], asOf = '9999'): Notice | null {
  const right = all.filter((u) => types.includes(u.type)), curated = right.filter((u) => u.source === 'retraction-watch')
  return (curated.length ? curated : right).map((u) => ({
    notice: u.DOI, source: u.source ?? 'publisher',
    on: u.updated['date-parts'][0].map((p, i) => String(p).padStart(i ? 2 : 4, '0')).join('-'),
  })).filter((w) => w.on <= asOf).sort((a, b) => a.on.localeCompare(b.on))[0] ?? null
}

export const plain = (s: string) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

const FEW = 10

/** Official Crossref records for many DOIs at once. A DOI that Crossref doesn't hold is left out. */
export async function crossref(dois: string[], get: Fetch): Promise<Map<string, Record_>> {
  const out = new Map<string, Record_>()
  // Crossref answers for one paper in under a second and for a list in up to ten, so a short list is asked one by one.
  const odd = dois.filter((d) => dois.length <= FEW || d.includes(',')), simple = dois.filter((d) => !odd.includes(d))
  const keep = (m: { DOI: string; title?: string[]; author?: { family?: string }[]; 'updated-by'?: Update[] }) =>
    out.set(m.DOI.toLowerCase(), { doi: m.DOI.toLowerCase(), title: plain(m.title?.[0] ?? m.DOI), updates: m['updated-by'] ?? [], authors: (m.author ?? []).flatMap((a) => a.family ?? []) })
  for (let i = 0; i < simple.length; i += 20) {
    const part = simple.slice(i, i + 20)
    const url = `https://api.crossref.org/works?rows=${part.length}&select=DOI,title,author,updated-by&filter=${part.map((d) => `doi:${encodeURIComponent(d)}`).join(',')}`
    ;((await (await get(url)).json()) as { message: { items: never[] } }).message.items.forEach(keep)
  }
  const one = async (d: string) => {
    try { keep(((await (await get(`https://api.crossref.org/works/${encodeURIComponent(d)}`)).json()) as { message: never }).message) }
    catch (e) { if (!/HTTP 404/.test((e as Error).message)) throw e }
  }
  for (let i = 0; i < odd.length; i += 2) await Promise.all(odd.slice(i, i + 2).map(one))
  return out
}

async function doisFor(refs: Ref[], get: Fetch): Promise<Map<string, string>> {
  const ids = refs.flatMap((r) => ('pmid' in r ? [`(EXT_ID:${r.pmid} AND SRC:MED)`] : 'pmcid' in r ? [`PMCID:${r.pmcid}`] : []))
  const out = new Map<string, string>()
  if (!ids.length) return out
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&pageSize=100&query=${encodeURIComponent(ids.join(' OR '))}`
  const found = ((await (await get(url)).json()) as { resultList: { result: { pmid?: string; pmcid?: string; doi?: string }[] } }).resultList.result
  for (const r of found) if (r.doi) { if (r.pmid) out.set(r.pmid, r.doi.toLowerCase()); if (r.pmcid) out.set(r.pmcid, r.doi.toLowerCase()) }
  return out
}

/** Looks up every paper a text cites. `known` answers from shared memory first, so a paper already found withdrawn is not looked up again. */
export async function checkRefs(refs: Ref[], get: Fetch, known: Known = async () => null): Promise<(Source & { authors?: string[] })[]> {
  const ids = await doisFor(refs, get)
  const list = refs.map((r) => ({
    cited: 'doi' in r ? r.doi : 'pmid' in r ? `PMID ${r.pmid}` : r.pmcid,
    doi: 'doi' in r ? r.doi : ids.get('pmid' in r ? r.pmid : r.pmcid) ?? null,
  })).filter((r, i, all) => !r.doi || all.findIndex((x) => x.doi === r.doi) === i)
  const remembered = new Map<string, Notice & { title?: string }>()
  for (const { doi } of list) if (doi) { const n = await known(doi); if (n) remembered.set(doi, n) }
  const records = await crossref(list.flatMap((r) => (r.doi && !remembered.has(r.doi) ? [r.doi] : [])), get)
  return list.map(({ cited, doi }) => {
    const memory = doi ? remembered.get(doi) : undefined
    if (memory) return { cited, doi, title: memory.title ?? null, status: 'withdrawn', on: memory.on, notice: memory.notice, fromMemory: true }
    const record = doi ? records.get(doi) : undefined
    if (!record) return { cited, doi, title: null, status: 'unknown' }
    return { cited, doi, title: record.title, ...statusOf(record.updates), authors: record.authors }
  })
}

export function statusOf(updates: Update[]): Pick<Source, 'status' | 'on' | 'notice'> {
  const gone = withdrawalIn(updates), worry = firstOf(updates, ['expression_of_concern']), hit = gone ?? worry
  return { status: gone ? 'withdrawn' : worry ? 'concern' : 'clear', ...(hit && { on: hit.on, notice: hit.notice }) }
}

export function verdictOn(sources: Source[]): string {
  const n = (s: Source['status']) => sources.filter((x) => x.status === s).length
  const papers = (k: number) => `${k} ${k === 1 ? 'paper' : 'papers'}`
  const links = sources.filter((x) => x.status === 'mismatch' || x.wrongLink).length
  const missed = `${n('unknown') ? ` We could not find ${papers(n('unknown'))} in the official records, so check ${n('unknown') === 1 ? 'it' : 'them'} by hand. AI tools sometimes invent papers.` : ''}${links ? ` ${links === 1 ? 'One link leads' : `${links} links lead`} to a different paper from the one named.` : ''}`
  if (n('withdrawn')) return `${n('withdrawn')} of ${papers(sources.length)} behind this answer ${n('withdrawn') === 1 ? 'has' : 'have'} been withdrawn. Do not rely on it until it has been worked out again without ${n('withdrawn') === 1 ? 'it' : 'them'}.${missed}`
  if (n('concern')) return `None is withdrawn, but the journal has raised concerns about ${papers(n('concern'))}. Read the notice before relying on this answer.${missed}`
  if (n('clear')) return `No withdrawals found for the ${papers(n('clear'))} we could check. This does not mean the answer is right, only that these papers still stand.${missed}`
  if (links) return missed.trim()
  return `We could not find any of these in the official records. Check them by hand: AI tools sometimes invent papers.`
}
