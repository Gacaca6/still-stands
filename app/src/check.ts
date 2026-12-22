export interface Counts { events1: number; total1: number; events2: number; total2: number }

/** Says why the model's reading of a table row can't be trusted, or null when every number is in the row, in the right place. */
export function whyNot(row: string, c: Counts): string | null {
  const values = [c.events1, c.total1, c.events2, c.total2]
  if (!values.every((v) => Number.isInteger(v) && v >= 0)) return 'a count is not a whole number'
  if (c.events1 > c.total1 || c.events2 > c.total2) return 'more deaths than people'
  const pairs = [...row.matchAll(/(\d+)\s*\/\s*(\d+)/g)].map((m) => `${+m[1]}/${+m[2]}`)
  if (pairs.length !== 2) return `the row has ${pairs.length} deaths/total figures, not 2`
  if (pairs[0] !== `${c.events1}/${c.total1}`) return `treated group read as ${c.events1}/${c.total1}, the source says ${pairs[0]}`
  if (pairs[1] !== `${c.events2}/${c.total2}`) return `comparison group read as ${c.events2}/${c.total2}, the source says ${pairs[1]}`
  return null
}
