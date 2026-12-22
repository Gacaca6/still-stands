import { patientFetch } from './fetch.ts'

/** Fetches an open-access article from Europe PMC and gives back its table rows as plain text. */
export async function tableRows(pmcid: string): Promise<string[]> {
  return rowsOf(await (await patientFetch(`https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`)).text())
}

export const rowsOf = (xml: string) =>
  [...xml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => plain(c[1])).join(' | '))

const plain = (html: string) => html.replace(/<[^>]+>/g, ' ')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
