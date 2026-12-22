import type { State, Answer } from './state.ts'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const day = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}` }
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export const doiUrl = (doi: string) => `https://doi.org/${encodeURI(doi)}`
const link = (doi: string) => `<a href="${esc(doiUrl(doi))}">${esc(doi)}</a>`

export type Standing = 'changed' | 'moved' | 'untouched' | 'gone'
export const standing = (a: Answer): Standing =>
  a.corrections.some((c) => c.verdict === 'nothing-left') ? 'gone' : a.corrections.some((c) => c.verdict === 'changed') ? 'changed' : a.corrections.length ? 'moved' : 'untouched'
export const STANDING: Record<Standing, string> = { changed: 'Conclusion changed', moved: 'Numbers corrected', untouched: 'Not affected', gone: 'No evidence left' }

/** The audit report: one file a person can read, print or send, built only from what Meko recorded. */
export function reportHtml(s: State): string {
  const answers = s.answers.map((a) => `
<section><h2>${esc(a.asked)}</h2><p class="tag ${standing(a)}">${STANDING[standing(a)]}</p>
<p>From: ${esc(a.source.title)} (${a.source.year}), ${link(a.source.doi)}. ${esc(a.note)}</p>
${a.versions.map((v) => { const c = a.corrections.find((x) => x.version === v.version); return `
<h3>Version ${v.version}${c ? `, after ${c.withdrawals.map((w) => `${esc(w.study)} was withdrawn on ${day(w.on)}`).join(' and ')}` : ', the first answer'}</h3><p class="answer">${esc(v.text)}</p>
${c ? `<p>${esc(c.why)}</p><p>Official notice: ${c.withdrawals.map((w) => link(w.notice)).join(', ')}. ${c.rule ? `Rule applied: ${esc(c.rule)}` : ''}</p>
<p>${c.byAnalyst ? (c.lookupInLog ? 'Cross-check passed: the answer says it used this paper, and the call log shows the lookup.' : 'Cross-check failed: the answer says it used this paper, but the call log shows no lookup. A person should look.') : 'The previous version was itself a correction, so its list of papers was used.'}</p>` : ''}` }).join('')}
<table><caption>The trials behind this answer</caption><tr><th>Trial</th><th>With ${esc(a.treatment)}</th><th>Without</th><th>Status</th><th>Read from</th></tr>
${a.evidence.map((e) => `<tr><td>${esc(e.study)}<br>${link(e.doi)}</td><td>${e.events1} of ${e.total1}</td><td>${e.events2} of ${e.total2}</td><td>${e.withdrawn ? `Withdrawn ${day(e.withdrawn.on)}` : 'Not withdrawn'}</td><td>${esc(e.readWhere)}, by ${esc(e.model)}: "${esc(e.quote)}"</td></tr>`).join('')}</table></section>`).join('')
  const decisions = s.decisions.map((d) => `<tr><td>${d.n}</td><td>${esc(d.agent)}</td><td>${esc(d.at.slice(0, 19).replace('T', ' '))}</td><td>${esc(d.input)}</td><td>${esc(d.output)}</td><td>${esc(d.reasoning)}<ol>${d.plan.map((p) => `<li>${esc(p)}</li>`).join('')}</ol></td></tr>`).join('')
  const changed = s.answers.filter((a) => standing(a) === 'changed').length, moved = s.answers.filter((a) => standing(a) === 'moved').length
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Still Stands audit report</title>
<style>body{font:16px/1.55 system-ui,sans-serif;color:#16212b;max-width:1000px;margin:2rem auto;padding:0 1.2rem}h1,h2,h3{line-height:1.25}h2{margin-top:2.4rem;border-top:2px solid #16212b;padding-top:1rem}.answer{font-size:1.1rem;font-weight:600}table{border-collapse:collapse;width:100%;font-size:.86rem;margin:1rem 0}caption{text-align:left;font-weight:600;padding:.4rem 0}td,th{border:1px solid #c5ccd3;padding:.45rem;text-align:left;vertical-align:top;overflow-wrap:anywhere}ol{margin:.3rem 0;padding-left:1.1rem}.tag{font-weight:700}.changed,.gone{color:#a3211b}.moved{color:#7a4f00}.untouched{color:#17613f}.wide{overflow-x:auto}</style>
<h1>Still Stands: audit report</h1>
<p>${s.answers.length} answers built on ${s.papers} papers. ${changed} changed its conclusion, ${moved} had its numbers corrected, ${s.answers.length - changed - moved} not affected. ${s.decisions.length} decisions recorded.${s.allClear ? ` Records last checked on ${day(s.allClear)}.` : ''}</p>
<p>Every line comes from what the agents recorded in Meko at the time. This is not medical advice.</p>${answers}
<section><h2>Every decision, in order</h2><div class="wide"><table><tr><th>#</th><th>Agent</th><th>Time (UTC)</th><th>Question</th><th>Decision</th><th>Why, and the steps taken</th></tr>${decisions}</table></div></section></html>`
}
