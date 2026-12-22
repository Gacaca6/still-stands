export type Measure = 'RR' | 'OR' | 'RD' | 'HR' | 'IRR' | 'MD' | 'SMD'

/**
 * fixed-iv   fixed effect, inverse variance
 * fixed-mh   fixed effect, Mantel-Haenszel (events and totals only)
 * random-iv  random effects, DerSimonian-Laird
 * random-mh  random effects as RevMan does it, with Mantel-Haenszel heterogeneity
 * random-reml  random effects, restricted maximum likelihood
 * random-hksj  DerSimonian-Laird with the Hartung-Knapp-Sidik-Jonkman interval
 */
export type Model =
  | 'fixed-iv' | 'fixed-mh' | 'random-iv' | 'random-mh' | 'random-reml' | 'random-hksj'

interface Base {
  id: string
  label: string
  doi?: string
}

export type Study =
  | (Base & { kind: 'binary'; events1: number; total1: number; events2: number; total2: number })
  | (Base & {
      kind: 'continuous'
      mean1: number; sd1: number; total1: number
      mean2: number; sd2: number; total2: number
    })
  | (Base & { kind: 'estimate'; estimate: number; low: number; high: number })

export interface Pooled {
  /** On the reader's scale: ratios are ratios, not logs. */
  estimate: number
  low: number
  high: number
  p: number
  /** Studies that carried information. Studies with no events in either arm are left out. */
  studies: number
  q: number
  i2: number
  tau2: number
  /** Share of the total weight, by study id, adding up to 1. */
  weights: Record<string, number>
}
