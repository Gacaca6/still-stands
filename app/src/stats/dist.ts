/** Normal, t and chi-square distributions. Written out so the maths has no dependency to trust. */

const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
]

export function logGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x)
  const z = x - 1
  let sum = 0.99999999999980993
  LANCZOS.forEach((c, i) => (sum += c / (z + i + 1)))
  const t = z + 7.5
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum)
}

/** Upper regularised incomplete gamma, Q(a, x). */
function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1
  const front = Math.exp(-x + a * Math.log(x) - logGamma(a))
  if (x < a + 1) {
    let term = 1 / a
    let sum = term
    for (let n = 1; n < 1000; n++) {
      term *= x / (a + n)
      sum += term
      if (term < sum * 1e-16) break
    }
    return 1 - sum * front
  }
  let b = x + 1 - a
  let c = 1e300
  let d = 1 / b
  let h = d
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a)
    b += 2
    d = 1 / (an * d + b || 1e-300)
    c = b + an / c || 1e-300
    const step = d * c
    h *= step
    if (Math.abs(step - 1) < 1e-15) break
  }
  return front * h
}

/** Probability that a chi-square value with `df` degrees of freedom exceeds `x`. */
export const chiSquareUpper = (x: number, df: number) => (df <= 0 ? 1 : gammaQ(df / 2, x / 2))

/** Two-sided p-value for a standard normal statistic. */
export const normalTwoSided = (z: number) => gammaQ(0.5, (z * z) / 2)

/** Regularised incomplete beta, I_x(a, b), by continued fraction. */
function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a)
  const front = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x),
  )
  let c = 1
  let d = 1 / (1 - ((a + b) * x) / (a + 1) || 1e-300)
  let h = d
  for (let m = 1; m < 1000; m++) {
    const even = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m))
    d = 1 / (1 + even * d || 1e-300)
    c = 1 + even / c || 1e-300
    h *= d * c
    const odd = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1))
    d = 1 / (1 + odd * d || 1e-300)
    c = 1 + odd / c || 1e-300
    const step = d * c
    h *= step
    if (Math.abs(step - 1) < 1e-15) break
  }
  return (front * h) / a
}

/** Two-sided p-value for a t statistic. */
export const tTwoSided = (t: number, df: number) => incompleteBeta(df / (df + t * t), df / 2, 0.5)

/** Finds the positive value whose two-sided p-value is `alpha`. */
function invert(pValue: (x: number) => number, alpha: number): number {
  let low = 0
  let high = 1
  while (pValue(high) > alpha) high *= 2
  for (let i = 0; i < 200 && high - low > 1e-14 * high; i++) {
    const middle = (low + high) / 2
    if (pValue(middle) > alpha) low = middle
    else high = middle
  }
  return (low + high) / 2
}

export const Z95 = invert(normalTwoSided, 0.05)
export const tCritical95 = (df: number) => invert((t) => tTwoSided(t, df), 0.05)
