import { isRatio } from './effects.ts'
import type { Measure, Study } from './types.ts'

export type Kind = Study['kind']
export const COLUMNS: Record<Kind, readonly string[]> = {
  binary: ['events (treated)', 'total (treated)', 'events (control)', 'total (control)'],
  continuous: ['mean (treated)', 'SD (treated)', 'total (treated)', 'mean (control)', 'SD (control)', 'total (control)'],
  estimate: ['estimate', 'lower limit', 'upper limit'],
}
export const MEASURES: Record<Kind, readonly Measure[]> = {
  binary: ['RR', 'OR', 'RD'], continuous: ['MD', 'SMD'], estimate: ['RR', 'OR', 'HR', 'IRR', 'RD', 'MD', 'SMD'],
}

const DOI = /10\.\d{4,9}\/[^\s"]+/i
const PLAIN = /^[-\u2212]?\d+(\.\d+)?$/
const MAX_STUDIES = 500

/** Reads rows pasted from a spreadsheet: a name, an optional DOI, then the numbers for this kind of data. */
export function readTable(text: string, kind: Kind, measure: Measure): { studies: Study[]; problems: string[] } {
  const studies: Study[] = []
  const problems: string[] = []
  const lines = text.split(/\r?\n/).map((raw, i) => ({ raw, n: i + 1 })).filter((l) => l.raw.trim())
  const split = text.includes('\t') ? '\t' : text.includes(';') ? ';' : ','
  if (lines.length > MAX_STUDIES + 1) return { studies, problems: [`That is more than ${MAX_STUDIES} rows.`] }

  for (const [index, { raw, n }] of lines.entries()) {
    const cells = raw.split(split).map((c) => c.trim().replace(/^"(.*)"$/, '$1'))
    const at = cells.findIndex((c, i) => i > 0 && DOI.test(c))
    const doi = at > 0 ? cells[at].match(DOI)![0].replace(/[.,)]+$/, '').toLowerCase() : undefined
    const label = cells[0] || `Row ${n}`
    const numbers = cells.slice(1).filter((c, i) => i + 1 !== at && c !== '')
    if (index === 0 && !numbers.some((c) => PLAIN.test(c))) continue

    const problem = (why: string) => problems.push(`Row ${n} (${label}): ${why}`)
    const want = COLUMNS[kind]
    if (numbers.length !== want.length) {
      problem(`expected ${want.length} numbers (${want.join(', ')}) but found ${numbers.length}.`)
      continue
    }
    const bad = numbers.find((c) => !PLAIN.test(c))
    if (bad !== undefined) {
      problem(`"${bad}" is not a plain number. Write 1234.5, with a point and no thousands mark.`)
      continue
    }
    const v = numbers.map((c) => Number(c.replace('\u2212', '-')))
    const base = { id: String(n), label, doi }
    if (kind === 'binary') {
      const [events1, total1, events2, total2] = v
      if (!v.every((x) => Number.isInteger(x) && x >= 0)) problem('events and totals must be whole numbers.')
      else if (total1 === 0 || total2 === 0) problem('a group has no people in it.')
      else if (events1 > total1 || events2 > total2) problem('there are more events than people.')
      else studies.push({ ...base, kind, events1, total1, events2, total2 })
    } else if (kind === 'continuous') {
      const [mean1, sd1, total1, mean2, sd2, total2] = v
      if (sd1 <= 0 || sd2 <= 0) problem('a standard deviation must be above zero.')
      else if (![total1, total2].every((x) => Number.isInteger(x) && x >= 2)) problem('each group needs at least two people.')
      else studies.push({ ...base, kind, mean1, sd1, total1, mean2, sd2, total2 })
    } else {
      const [estimate, low, high] = v
      if (isRatio(measure) && low <= 0) problem('a ratio and its limits must be above zero.')
      else if (!(low <= estimate && estimate <= high && low < high)) problem('the estimate must lie between its limits.')
      else studies.push({ ...base, kind, estimate, low, high })
    }
  }
  const seen = new Set<string>()
  for (const s of studies) {
    if (s.doi && seen.has(s.doi)) problems.push(`${s.label}: its DOI appears twice. If one trial gave two rows, check that nobody is counted twice.`)
    if (s.doi) seen.add(s.doi)
  }
  return { studies, problems }
}
