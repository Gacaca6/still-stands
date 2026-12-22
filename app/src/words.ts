import type { Pooled } from './stats/types.ts'
const two = (x: number) => x.toFixed(2)
export const figures = (p: Pooled) => `risk ratio ${two(p.estimate)}, 95% interval ${two(p.low)} to ${two(p.high)}, ${p.studies} trials`

/** Turns a risk ratio into one plain sentence. No model writes this, so no number can drift. */
export function plainAnswer(p: Pooled, treatment: string, outcome: string, highRisk = 0): string {
  const change = Math.round(Math.abs(1 - p.estimate) * 100)
  const caution = highRisk ? ` Be careful: ${highRisk} of them ${highRisk === 1 ? 'is' : 'are'} at high risk of bias, so the true effect may be smaller or absent.` : ''
  if (p.low > 1 || p.high < 1) return `These trials show ${change}% ${p.estimate < 1 ? 'fewer' : 'more'} ${outcome} with ${treatment} (${figures(p)}).${caution}`
  return `These trials do not show a clear difference in ${outcome} with ${treatment} (${figures(p)}).${caution}`
}
