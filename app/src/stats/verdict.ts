import { isRatio } from './effects.ts'
import { pool } from './pool.ts'
import type { Measure, Model, Pooled, Study } from './types.ts'

/**
 * stands         same direction, same significance
 * changed        direction or significance differs
 * nothing-left   every study with information was withdrawn
 * needs-check    we cannot say, and `reason` explains why
 */
export type Status = 'stands' | 'changed' | 'nothing-left' | 'needs-check'

export interface Interval {
  estimate: number
  low: number
  high: number
}

export interface Comparison {
  status: Exclude<Status, 'needs-check'>
  directionChanged: boolean
  significanceChanged: boolean
  /** The effect grew or shrank by more than half, the third measure used in the BMJ 2025 study. */
  sizeChanged: boolean
}

/** Figures copied from a review as printed, so "0.90" keeps its two decimal places. */
export interface Printed {
  estimate: string
  low: string
  high: string
}

export type Verdict =
  | { status: 'needs-check'; reason: string; before: Pooled | null; after: null }
  | (Comparison & { before: Pooled; after: Pooled | null })

const noEffect = (m: Measure) => (isRatio(m) ? 1 : 0)
const scale = (m: Measure) => (isRatio(m) ? Math.log : (x: number) => x)

export function isSignificant(i: Interval, measure: Measure): boolean {
  const none = noEffect(measure)
  return i.low > none || i.high < none
}

/** Compares an answer before and after removal. `after` is null when nothing is left. */
export function compare(before: Interval, after: Interval | null, measure: Measure): Comparison {
  if (!after) {
    return { status: 'nothing-left', directionChanged: false, significanceChanged: false, sizeChanged: false }
  }
  const to = scale(measure)
  const b = to(before.estimate)
  const a = to(after.estimate)
  const directionChanged = a * b < 0
  const significanceChanged = isSignificant(before, measure) !== isSignificant(after, measure)
  const sizeChanged = b !== 0 && Math.abs(a - b) / Math.abs(b) > 0.5
  return {
    status: directionChanged || significanceChanged ? 'changed' : 'stands',
    directionChanged, significanceChanged, sizeChanged,
  }
}

/** True when our figure matches a printed one, allowing one unit in its last decimal place. */
export function matchesPrinted(value: number, printed: string): boolean {
  const text = printed.trim().replace('\u2212', '-')
  if (!/^-?\d+(\.\d+)?$/.test(text)) return false
  const places = text.split('.')[1]?.length ?? 0
  return Math.abs(value - Number(text)) <= 1.000001 * 10 ** -places
}

/**
 * Removes the withdrawn studies and says whether the answer holds.
 * If the review's own printed answer cannot be reproduced first, no verdict is given.
 */
export function judge(
  studies: Study[], withdrawn: ReadonlySet<string>, measure: Measure, model: Model, printed?: Printed,
): Verdict {
  const before = pool(studies, measure, model)
  if (!before) {
    return { status: 'needs-check', reason: 'None of these studies has any events to compare.', before, after: null }
  }
  if (printed) {
    const parts = ['estimate', 'low', 'high'] as const
    const wrong = parts.filter((k) => !matchesPrinted(before[k], printed[k]))
    if (wrong.length > 0) {
      const ours = parts.map((k) => before[k].toFixed(3)).join(', ')
      const theirs = parts.map((k) => printed[k].trim()).join(', ')
      return {
        status: 'needs-check', before, after: null,
        reason: `We could not reproduce the published answer. It says ${theirs}; we get ${ours}. Check the numbers, the method and the effect type.`,
      }
    }
  }
  const after = pool(studies.filter((s) => !withdrawn.has(s.id)), measure, model)
  return { ...compare(before, after, measure), before, after }
}
