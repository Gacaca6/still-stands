/** Draws random papers from Crossref, writes them the way AI answers do (no links), and counts how many the checker finds. Usage: node tools/title-check.ts [how many] [withdrawn | ordinary] */
import { crossref, plain } from '../app/src/refs.ts'
import { checkText } from '../app/src/written.ts'
import { patientFetch } from '../app/src/fetch.ts'

const each = Number(process.argv[2] ?? 8), only = process.argv[3], api = 'https://api.crossref.org/works'
const get = (url: string) => patientFetch(url, 1500, 6)
const items = async (query: string) => ((await (await get(`${api}?${query}`)).json()) as { message: { items: any[] } }).message.items
const FIELDS = 'DOI,title,author,issued,container-title'
const notices = only === 'ordinary' ? [] : await items(`sample=${Math.min(100, each * 3)}&filter=update-type:retraction,type:journal-article&select=DOI,update-to`)
const gone: any[] = []
for (const n of notices) {
  if (gone.length >= each) break
  const doi = n['update-to']?.find((u: any) => u.type === 'retraction')?.DOI
  if (!doi || doi.toLowerCase() === n.DOI.toLowerCase()) continue
  try { gone.push(((await (await get(`${api}/${encodeURIComponent(doi)}`)).json()) as any).message) } catch { /* not held by Crossref */ }
}
const usable = (w: any) => plain(w.title?.[0] ?? '').split(' ').length >= 5 && w.author?.[0]?.family && w.issued?.['date-parts']?.[0]?.[0] && w['container-title']?.[0]
const fine = only === 'withdrawn' ? [] : (await items(`sample=${each * 3}&filter=type:journal-article,from-pub-date:2000&select=${FIELDS}`)).filter(usable).slice(0, each)
const styles = [
  (a: string, t: string, j: string, y: number) => `1. ${a} AB, et al. ${t}. ${j}. ${y}.`,
  (a: string, t: string, j: string, y: number) => `${a}, A. B., & Others, C. (${y}). ${t}. ${j}, 12(3), 45–67.`,
  (a: string, t: string, j: string, y: number) => `- **${t}** – ${a} et al., *${j}* (${y})`,
  (a: string, t: string, j: string, y: number) => `2. ${a} et al. "${t.split(': ')[0]}." ${j}, ${y}.`,
]
const rows: string[] = []
for (const [kind, works] of [['withdrawn', gone.filter(usable)], ['ordinary', fine]] as const) {
  if (only && only !== kind) continue
  let right = 0, wrong = 0
  for (const [i, w] of works.entries()) {
    const title = plain(w.title[0]).replace(/^\s*(retracted|withdrawn)(\s+article)?\s*[:.-]\s*/i, '')
    const text = styles[i % 4](w.author[0].family, title, plain(w['container-title'][0]), w.issued['date-parts'][0][0])
    const s = (await checkText(text, get))[0], ok = s?.doi === w.DOI.toLowerCase()
    if (ok) right++; else { if (s?.doi) wrong++; rows.push(`${kind} ${w.DOI} -> ${s?.doi ?? 'not found'} (${s?.status})\n    ${text.slice(0, 220)}`) }
    if (kind === 'withdrawn' && ok && s.status !== 'withdrawn') rows.push(`${kind} ${w.DOI} found but shown as ${s.status}`)
  }
  console.log(`${kind}: ${right} of ${works.length} found, ${wrong} matched to another paper`)
}
console.log(rows.join('\n'))
