/** Checks the papers behind a pasted answer, including the ones it names without a link. Runs in Node and in the browser. */
import { checkRefs, findRefs, plain, statusOf, type Fetch, type Known, type Source, type Update } from './refs.ts'

interface Work { DOI: string; title?: string[]; author?: { family?: string }[]; issued?: { 'date-parts'?: number[][] }; 'container-title'?: string[]; 'updated-by'?: Update[] }
export interface Written { text: string; names: string[]; year: number | null; sure: boolean }

export const LIMIT = 40
const NAME = "\\p{Lu}[\\p{L}'’-]+", SURNAME = `(?:(?:van|von|de|der|den|del|la|le|el|al|di|da|dos)\\s+){0,3}${NAME}(?:\\s+${NAME}){0,2}`
const plainWords = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const joined = (s: string) => plainWords(s).replace(/ /g, '')
const tidy = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#>|]+/g, ' ').replace(/^\s*(?:[-•–]|\[?\d{1,3}[\].)])\s*/, '').replace(/\s+/g, ' ').trim()

/** Splits an answer into the pieces that could each name one paper. */
export function pieces(text: string): string[] {
  return text.split(/\r?\n/).flatMap((line) => (line.length > 300 ? line.split(/\s+(?=\[?\d{1,2}[\].)]\s+\p{Lu})/u) : [line]))
    .flatMap((line) => (line.length > 350 && !startsWithAuthor(tidy(line)) ? line.split(/(?<=[a-z)\]]{2}[.!?])\s+(?=\p{Lu})/u) : [line]))
    .map((s) => s.trim()).filter(Boolean)
}
const startsWithAuthor = (s: string) => new RegExp(`^${SURNAME}(?:,?\\s+(?:\\p{Lu}\\.?[ -]?){1,3}(?=[,.;\\s])|,?\\s+et al)`, 'u').test(s)

/** Reads one piece as a reference, or null when nothing in it looks like one. */
export function readWritten(piece: string): Written | null {
  const text = tidy(piece).slice(0, 600)
  const year = Number(text.match(/\b(?:19|20)\d\d\b/)?.[0]) || null
  const names = [...text.matchAll(new RegExp(`(${NAME})(?:\\s+\\p{Lu}{1,3}\\.?)?,?\\s+(?:et al|and colleagues|and others)`, 'gu'))].map((m) => m[1])
  if (startsWithAuthor(text)) names.push(...[...text.slice(0, 200).matchAll(new RegExp(`(${NAME}),?\\s+(?:\\p{Lu}\\.?[ -]?){1,3}(?=[,.;\\s])`, 'gu'))].map((m) => m[1]), text.match(new RegExp(NAME, 'u'))![0])
  const quoted = /["“][^"”]{25,}["”]/.test(text), listed = /^\s*(?:[-•–*]|\[?\d{1,3}[\].)])\s/.test(piece) || /\*\*?[^*]{25,}\*/.test(piece)
  const sure = Boolean((names.length && year) || (quoted && year))
  if (!sure && !(quoted || (listed && year && plainWords(text).split(' ').length >= 8))) return null
  return { text, names: [...new Set(names.map(joined))], year, sure }
}

/** Is this author named in the text? The full surname counts too, for names like Garcia Gigorro or van der Berg. */
const named = (written: Written, family: string) => written.names.includes(joined(family)) || (family.includes(' ') && ` ${plainWords(written.text)} `.includes(` ${plainWords(family)} `))
const titleOf = (w: Work) => plain(w.title?.[0] ?? '')
const NOTICE = /^(retraction|withdrawal|expression of concern|correction|corrigendum|erratum|comment|reply|response|editorial)\b/i

/** Whether a title is written out in the text. A long first part is enough, because answers often drop the subtitle. */
export function names(text: string, title: string): boolean {
  const inText = ` ${plainWords(text)} `
  const bare = title.replace(/^\s*(?:retracted|withdrawn)(?:\s+article)?\s*[:.-]\s*/i, '')
  return [bare, bare.split(/[:?]\s/)[0]].some((t) => { const w = plainWords(t); return w.split(' ').length >= 5 && inText.includes(` ${w} `) })
}

/** The paper a written reference means. Different papers can share a title, so a named author has to match too. */
export function pick(written: Written, works: Work[]): Work | null {
  const inText = ` ${plainWords(written.text)} `
  const scored = works.filter((w) => titleOf(w) && !NOTICE.test(titleOf(w)) && names(written.text, titleOf(w))).flatMap((w) => {
    const authors = (w.author ?? []).flatMap((a) => a.family || [])
    const author = authors.some((a) => named(written, a))
    if (written.names.length && authors.length && !author) return []
    const y = w.issued?.['date-parts']?.[0]?.[0], year = Boolean(y && written.year && Math.abs(y - written.year) <= 1)
    const journal = Boolean(w['container-title']?.some((j) => plainWords(j) && inText.includes(` ${plainWords(j)} `)))
    return [{ w, score: (author ? 4 : 0) + (year ? 2 : 0) + (journal ? 1 : 0), gone: statusOf(w['updated-by'] ?? []).status === 'withdrawn' }]
  })
  // When nothing else separates two papers, show the withdrawn one: a needless check costs less than a missed withdrawal.
  return scored.sort((a, b) => b.score - a.score || Number(b.gone) - Number(a.gone))[0]?.w ?? null
}

type Found = Source & { authors: string[] }
/** Answers already given, so pressing the button again after a busy moment carries on instead of starting over. */
const seen = new Map<string, Found | null>()
async function byTitle(written: Written, get: Fetch): Promise<Found | null> {
  const before = seen.get(written.text)
  if (before !== undefined) return before && { ...before }
  const found = await search(written, get)
  if (seen.size > 500) seen.clear()
  seen.set(written.text, found)
  return found && { ...found }
}
async function search(written: Written, get: Fetch): Promise<Found | null> {
  const url = `https://api.crossref.org/works?rows=6&select=DOI,title,author,issued,container-title,updated-by&query.bibliographic=${encodeURIComponent(written.text.slice(0, 350))}`
  const work = pick(written, ((await (await get(url)).json()) as { message: { items: Work[] } }).message.items)
  if (!work) return null
  return { cited: written.text, doi: work.DOI.toLowerCase(), title: titleOf(work), ...statusOf(work['updated-by'] ?? []), byTitle: true, authors: (work.author ?? []).map((a) => a.family ?? '') }
}

/** Does the linked paper have nothing in common with the reference written next to the link? */
export function elsewhere(written: Written, title: string, authors: string[]): boolean {
  if (!written.sure || !written.names.length || !authors.length || authors.some((a) => named(written, a))) return false
  if (names(written.text, title)) return false
  const inText = new Set(plainWords(written.text).split(' ')), words = plainWords(title).split(' ').filter((w) => w.length > 3)
  return words.length > 2 && words.filter((w) => inText.has(w)).length / words.length < 0.35
}

/** Looks up every paper an answer cites, by link or by name. */
export async function checkText(text: string, get: Fetch, known?: Known, step: (done: number, of: number) => void = () => {}): Promise<Source[]> {
  const parts = pieces(text).map((piece) => ({ refs: findRefs(piece), written: readWritten(piece) }))
  const linked = findRefs(text), unlinked = parts.flatMap((p) => (p.refs.length || !p.written ? [] : [p.written]))
  const total = linked.length + unlinked.length
  if (total > LIMIT) throw new TooMany(total)
  const sources = (await checkRefs(linked, get, known)) as (Source & { authors?: string[] })[]
  for (const { refs, written } of parts) {
    if (refs.length !== 1 || !written) continue
    const cited = 'doi' in refs[0] ? refs[0].doi : 'pmid' in refs[0] ? `PMID ${refs[0].pmid}` : refs[0].pmcid
    const at = sources.findIndex((s) => s.cited === cited), s = sources[at]
    if (!s || s.status === 'withdrawn') continue
    const wrong = s.status !== 'unknown' && elsewhere(written, s.title ?? '', s.authors ?? [])
    if (!wrong && s.status !== 'unknown') continue
    const found = written.sure ? await byTitle(written, get) : null
    if (found) sources[at] = { ...found, wrongLink: cited }
    else if (wrong) sources[at] = { ...s, status: 'mismatch' }
  }
  // A search by title takes Crossref several seconds, and it turns away visitors who send many at once. So: two at a time.
  const looked: { written: Written; found: Found | null }[] = []
  for (let i = 0; i < unlinked.length; i += 2) {
    step(linked.length + i, total)
    looked.push(...await Promise.all(unlinked.slice(i, i + 2).map(async (written) => ({ written, found: await byTitle(written, get) }))))
  }
  for (const { found } of looked) if (found && !sources.some((s) => s.doi === found.doi)) sources.push(found)
  // "Hill et al. (2022)" in a sentence is not a missing paper when Hill's paper is already in the list.
  const authors = new Set(sources.flatMap((s) => (s.authors ?? []).map(joined)))
  for (const { written, found } of looked) if (!found && written.sure && !(written.names.length && written.names.every((n) => authors.has(n)))) sources.push({ cited: written.text.length > 160 ? `${written.text.slice(0, 157)}…` : written.text, doi: null, title: null, status: 'unknown' })
  return sources.map(({ authors: _, ...s }) => s)
}
export class TooMany extends Error { constructor(n: number) { super(`That text cites ${n} papers. Check up to ${LIMIT} at a time.`) } }
export const NONE = 'We found no papers in that text. Include the reference list, or the links the answer cites.'
