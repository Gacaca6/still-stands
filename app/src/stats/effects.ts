import type { Measure, Study } from './types.ts'

/** One study's effect on the scale it is pooled on (log scale for ratios), with its variance. */
export interface Effect {
  id: string
  y: number
  v: number
}

export const isRatio = (m: Measure) => m === 'RR' || m === 'OR' || m === 'HR' || m === 'IRR'

/** Turns one study into an effect, or null when it carries no information (no events in either arm). */
export function effectOf(study: Study, measure: Measure): Effect | null {
  if (study.kind === 'estimate') {
    const { estimate, low, high } = study
    const [y, l, h] = isRatio(measure) ? [estimate, low, high].map(Math.log) : [estimate, low, high]
    return { id: study.id, y, v: ((h - l) / (2 * 1.959963984540054)) ** 2 }
  }
  if (study.kind === 'binary') return binaryEffect(study, measure)
  return continuousEffect(study, measure)
}

function binaryEffect(s: Extract<Study, { kind: 'binary' }>, measure: Measure): Effect | null {
  let a = s.events1
  let b = s.total1 - s.events1
  let c = s.events2
  let d = s.total2 - s.events2
  if (measure !== 'RD' && ((a === 0 && c === 0) || (b === 0 && d === 0))) return null
  // Half an event is added to every cell, but only in a study that has an empty cell.
  if (a === 0 || b === 0 || c === 0 || d === 0) {
    a += 0.5
    b += 0.5
    c += 0.5
    d += 0.5
  }
  const n1 = a + b
  const n2 = c + d
  if (measure === 'OR') {
    return { id: s.id, y: Math.log((a * d) / (b * c)), v: 1 / a + 1 / b + 1 / c + 1 / d }
  }
  if (measure === 'RR') {
    return { id: s.id, y: Math.log(a / n1 / (c / n2)), v: 1 / a - 1 / n1 + 1 / c - 1 / n2 }
  }
  return { id: s.id, y: a / n1 - c / n2, v: (a * b) / n1 ** 3 + (c * d) / n2 ** 3 }
}

function continuousEffect(s: Extract<Study, { kind: 'continuous' }>, measure: Measure): Effect {
  const { mean1, sd1, total1: n1, mean2, sd2, total2: n2 } = s
  if (measure === 'MD') {
    return { id: s.id, y: mean1 - mean2, v: sd1 ** 2 / n1 + sd2 ** 2 / n2 }
  }
  // Hedges' g with the usual small-sample correction and RevMan's variance.
  const n = n1 + n2
  const pooled = Math.sqrt(((n1 - 1) * sd1 ** 2 + (n2 - 1) * sd2 ** 2) / (n - 2))
  const g = ((mean1 - mean2) / pooled) * (1 - 3 / (4 * n - 9))
  return { id: s.id, y: g, v: n / (n1 * n2) + g ** 2 / (2 * (n - 3.94)) }
}
