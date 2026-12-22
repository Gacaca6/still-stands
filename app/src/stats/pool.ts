import { Z95, chiSquareUpper, normalTwoSided, tCritical95, tTwoSided } from './dist.ts'
import { type Effect, effectOf, isRatio } from './effects.ts'
import type { Measure, Model, Pooled, Study } from './types.ts'

type Binary = Extract<Study, { kind: 'binary' }>

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

/** Combines studies into one answer, or returns null when no study carries any information. */
export function pool(studies: Study[], measure: Measure, model: Model): Pooled | null {
  const pairs = studies.flatMap((s) => {
    const e = effectOf(s, measure)
    return e ? [{ s, e }] : []
  })
  if (pairs.length === 0) return null
  const effects = pairs.map((p) => p.e)
  const usesMh = model === 'fixed-mh' || model === 'random-mh'
  if (usesMh && pairs.some((p) => p.s.kind !== 'binary')) {
    throw new Error('Mantel-Haenszel needs events and totals for every study.')
  }
  const mh = usesMh ? mantelHaenszel(pairs.map((p) => p.s as Binary), measure) : null

  const w = effects.map((e) => 1 / e.v)
  const centre = mh ? mh.y : mean(effects, w)
  const q = sum(effects.map((e, i) => w[i] * (e.y - centre) ** 2))
  const df = effects.length - 1
  const i2 = q > 0 ? Math.max(0, (q - df) / q) : 0
  const common = { studies: effects.length, q, i2 }

  if (model === 'fixed-iv' || model === 'fixed-mh') {
    const se = mh ? mh.se : Math.sqrt(1 / sum(w))
    const weights = mh ? mh.weights : w
    return { ...common, tau2: 0, ...summary(centre, se, measure), ...share(effects, weights) }
  }

  const tau2 = model === 'random-reml' ? reml(effects) : momentTau2(w, q, df)
  const wr = effects.map((e) => 1 / (e.v + tau2))
  const y = mean(effects, wr)
  let se = Math.sqrt(1 / sum(wr))
  const knapp = model === 'random-hksj' && df > 0
  if (knapp) se *= Math.sqrt(sum(effects.map((e, i) => wr[i] * (e.y - y) ** 2)) / df)
  return { ...common, tau2, ...summary(y, se, measure, knapp ? df : undefined), ...share(effects, wr) }
}

const mean = (es: Effect[], w: number[]) => sum(es.map((e, i) => w[i] * e.y)) / sum(w)

/** DerSimonian-Laird estimate of the spread between studies. */
function momentTau2(w: number[], q: number, df: number): number {
  const total = sum(w)
  const c = total - sum(w.map((x) => x * x)) / total
  return df > 0 && c > 0 ? Math.max(0, (q - df) / c) : 0
}

/** Restricted maximum likelihood by Fisher scoring. */
function reml(effects: Effect[]): number {
  if (effects.length < 2) return 0
  const w0 = effects.map((e) => 1 / e.v)
  const m0 = mean(effects, w0)
  let tau2 = momentTau2(w0, sum(effects.map((e, i) => w0[i] * (e.y - m0) ** 2)), effects.length - 1)
  for (let i = 0; i < 500; i++) {
    const w = effects.map((e) => 1 / (e.v + tau2))
    const y = mean(effects, w)
    const s1 = sum(w)
    const s2 = sum(w.map((x) => x ** 2))
    const s3 = sum(w.map((x) => x ** 3))
    const fit = sum(effects.map((e, j) => w[j] ** 2 * (e.y - y) ** 2))
    const score = fit - s1 + s2 / s1
    const information = s2 - (2 * s3) / s1 + (s2 / s1) ** 2
    const next = Math.max(0, tau2 + score / information)
    if (Math.abs(next - tau2) < 1e-12) return next
    tau2 = next
  }
  throw new Error('The REML estimate did not settle.')
}

function mantelHaenszel(studies: Binary[], measure: Measure) {
  const cells = studies.map((s) => {
    let a = s.events1, b = s.total1 - s.events1, c = s.events2, d = s.total2 - s.events2
    if (a === 0 || b === 0 || c === 0 || d === 0) {
      a += 0.5; b += 0.5; c += 0.5; d += 0.5
    }
    return { a, b, c, d, n1: a + b, n2: c + d, n: a + b + c + d }
  })
  if (measure === 'OR') {
    const r = cells.map((x) => (x.a * x.d) / x.n)
    const s = cells.map((x) => (x.b * x.c) / x.n)
    const p = cells.map((x) => (x.a + x.d) / x.n)
    const o = cells.map((x) => (x.b + x.c) / x.n)
    const R = sum(r), S = sum(s)
    const v = sum(r.map((x, i) => p[i] * x)) / (2 * R * R)
      + sum(r.map((x, i) => p[i] * s[i] + o[i] * x)) / (2 * R * S)
      + sum(s.map((x, i) => o[i] * x)) / (2 * S * S)
    return { y: Math.log(R / S), se: Math.sqrt(v), weights: s }
  }
  if (measure === 'RR') {
    const r = cells.map((x) => (x.a * x.n2) / x.n)
    const s = cells.map((x) => (x.c * x.n1) / x.n)
    const p = cells.map((x) => (x.n1 * x.n2 * (x.a + x.c) - x.a * x.c * x.n) / x.n ** 2)
    return { y: Math.log(sum(r) / sum(s)), se: Math.sqrt(sum(p) / (sum(r) * sum(s))), weights: s }
  }
  // For risk differences, packages disagree on the standard error, so we cannot check ours.
  throw new Error(`Mantel-Haenszel is not supported for ${measure}. Use inverse variance.`)
}

function summary(y: number, se: number, measure: Measure, df?: number) {
  const critical = df === undefined ? Z95 : tCritical95(df)
  const out = isRatio(measure) ? Math.exp : (x: number) => x
  const p = df === undefined ? normalTwoSided(y / se) : tTwoSided(y / se, df)
  return { estimate: out(y), low: out(y - critical * se), high: out(y + critical * se), p }
}

function share(effects: Effect[], w: number[]) {
  const total = sum(w)
  return { weights: Object.fromEntries(effects.map((e, i) => [e.id, w[i] / total])) }
}
