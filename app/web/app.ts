import type { Answer, Check, State } from '../src/state.ts'
import type { Source } from '../src/refs.ts'
import { verdictOn } from '../src/refs.ts'
import { checkText, NONE, TooMany } from '../src/written.ts'
import { patientFetch } from '../src/fetch.ts'
import { day, doiUrl, reportHtml, standing, STANDING } from '../src/report.ts'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
type Child = Node | string | null | undefined | false
/** Builds an element. Text always goes in as text, so nothing a visitor pastes can run. */
function el(tag: string, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
  e.append(...children.filter((c): c is Node | string => !!c))
  return e
}
function svg(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  if (text) e.textContent = text
  return e
}
const paper = (doi: string, text = doi) => el('a', { href: doiUrl(doi), target: '_blank', rel: 'noopener' }, text)

/* Two ways to run: with a live Meko behind the page, or from a recorded run when the page is hosted on its own. */
interface Backend { start(): Promise<State>; next(): Promise<State>; check(text: string, step?: (done: number, of: number) => void): Promise<State>; restart(): Promise<State>; note: string }

function live(): Backend {
  const KEY = 'still-stands-workspace'
  let id = localStorage.getItem(KEY)
  const call = async (path: string, input?: object): Promise<State> => {
    let reply: Response
    try { reply = await fetch(`api/spaces${path}`, input ? { method: 'POST', body: JSON.stringify(input) } : {}) }
    catch { throw new Error('We could not reach the server. Check your connection and try again.') }
    const data = await reply.json().catch(() => ({ error: 'The server sent a reply we could not read. Please try again.' }))
    if (!reply.ok) throw Object.assign(new Error(data.error), { status: reply.status })
    id = data.id; localStorage.setItem(KEY, data.id)
    return data.state
  }
  const fresh = () => call('', {})
  return {
    note: 'You have your own private workspace. It is deleted within a day.',
    start: async () => { if (!id) return fresh(); try { return await call(`/${id}`) } catch (e) { if ((e as { status?: number }).status === 404) return fresh(); throw e } },
    next: () => call(`/${id}/next`, {}), check: (text) => call(`/${id}/check`, { text }), restart: fresh,
  }
}

function recorded(): Backend {
  let run: { on: string; states: State[] }, at = 0, checks: Check[] = []
  const now = (): State => ({ ...run.states[at], checks })
  const self: Backend = {
    note: '',
    start: async () => {
      try { run = await (await patientFetch(new URL('recorded.json', location.href).href, 700, 5)).json() }
      catch { throw new Error('The recorded run did not load. Check your connection and try again.') }
      self.note = `This page replays a real run of the agents, recorded on ${day(run.on)}. Checking your own answer is live: your browser asks the official records directly. Only the links and the written references are sent to them, never the rest of your text. To run the agents yourself, open the project on GitHub.`
      return now()
    },
    next: async () => { at = Math.min(at + 1, run.states.length - 1); return now() },
    restart: async () => { at = 0; return now() },
    check: async (text, step) => {
      let sources: Source[]
      try { sources = await checkText(text, (url) => patientFetch(url, 900, 6), undefined, step) }
      catch (e) { if (e instanceof TooMany) throw e; throw new Error('The official records did not answer. Wait a moment and try again.') }
      if (!sources.length) throw new Error(NONE)
      checks = [{ at: new Date().toISOString(), text, verdict: verdictOn(sources), sources }, ...checks]
      return now()
    },
  }
  return self
}

const backend = document.body.dataset.mode === 'recorded' ? recorded() : live()
let state: State | null = null, agent = 'all'

const TAG: Record<Source['status'], string> = { withdrawn: 'Withdrawn', concern: 'Concerns raised', clear: 'Not withdrawn', unknown: 'Not found', mismatch: 'Check the link' }
const ago = (a: Answer, doi: string) => a.evidence.find((e) => e.doi === doi)

function weights(a: Answer): HTMLElement {
  const v = a.versions[0], list = a.evidence.map((e) => ({ e, w: v.weights[e.doi] ?? 0 })).sort((x, y) => y.w - x.w)
  const percent = (w: number) => (w < 0.005 ? 'under 1%' : `${Math.round(w * 100)}%`)
  return el('div', { class: 'built' }, el('p', { class: 'fine' }, 'The trials it was first built on. A wider block had more say in the answer.'),
    el('ul', { class: 'weights' }, ...list.map(({ e, w }) => {
      const words = `${e.study}: ${percent(w)}${e.withdrawn ? ', withdrawn' : ''}`
      return el('li', { style: `flex:${Math.max(w, 0.004)} 1 0`, title: words, 'aria-label': words, class: `${e.withdrawn ? 'out' : ''} ${w < 0.12 ? 'small' : ''}` }, w >= 0.12 && `${e.study} ${percent(w)}`)
    })))
}

/** Each version of the answer as a dot and its 95% interval, on a log scale, against the line of no difference. */
function chart(a: Answer): SVGElement {
  const rows = a.versions.filter((v) => v.estimate != null), narrow = innerWidth < 640, W = narrow ? 330 : 640, H = 34 * rows.length + 58, left = narrow ? 92 : 150, right = narrow ? 10 : 20
  const lo = Math.min(0.5, ...rows.map((v) => v.low!)) * 0.9, hi = Math.max(1.6, ...rows.map((v) => v.high!)) * 1.08
  const x = (r: number) => left + (Math.log(r / lo) / Math.log(hi / lo)) * (W - left - right)
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': rows.map((v) => `Version ${v.version}: ${v.estimate!.toFixed(2)}, from ${v.low!.toFixed(2)} to ${v.high!.toFixed(2)}`).join('. ') + '. 1 means no difference.' })
  const font = { 'font-size': 14, fill: '#4b5b68', 'font-family': 'Plex, system-ui, sans-serif' }
  s.append(svg('line', { x1: x(1), x2: x(1), y1: 22, y2: H - 26, stroke: '#14222e', 'stroke-width': 1.5, 'stroke-dasharray': '4 4' }), svg('text', { x: x(1), y: 15, 'text-anchor': 'middle', ...font }, 'No difference'))
  rows.forEach((v, i) => {
    const y = 40 + i * 34, last = i === rows.length - 1, color = last ? '#12324a' : '#8c9aa6'
    s.append(svg('text', { x: 0, y: y + 5, ...font, fill: last ? '#14222e' : '#4b5b68', 'font-weight': last ? 600 : 400 }, i === 0 ? 'First answer' : `${narrow ? '' : 'After '}${day(a.corrections[i - 1]?.withdrawals[0]?.on ?? '').split(' ').slice(1).map((p) => p.slice(0, p.length === 4 ? 4 : 3)).join(' ')}`),
      svg('line', { x1: x(v.low!), x2: x(v.high!), y1: y, y2: y, stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round' }), svg('circle', { cx: x(v.estimate!), cy: y, r: 7.5, fill: color, stroke: '#fff', 'stroke-width': 2 }))
  })
  s.append(svg('text', { x: x(1) - 12, y: H - 6, 'text-anchor': 'end', ...font }, narrow ? '← fewer' : `← fewer ${a.outcome}`), svg('text', { x: x(1) + 12, y: H - 6, ...font }, 'more →'))
  return s
}

function why(a: Answer): HTMLElement[] {
  return a.corrections.map((c) => el('div', { class: 'why' },
    el('p', {}, el('strong', {}, `${c.withdrawals.map((w) => `The ${w.study} trial was withdrawn on ${day(w.on)}`).join('. ')}.`), ' ', ...c.withdrawals.map((w) => paper(w.notice, 'Read the official notice'))),
    el('p', {}, `It carried ${c.share}% of the weight in our answer.`, ...c.withdrawals.map((w) => { const e = ago(a, w.doi); return e && ` It reported ${e.events1} ${a.outcome} among ${e.total1} people given ${a.treatment}, and ${e.events2} among ${e.total2} who were not.` })),
    el('p', {}, c.verdict === 'changed' ? 'Without it, the conclusion changes.' : c.verdict === 'stands' ? 'Without it, the conclusion is the same, but the numbers move.' : 'Without it, no evidence is left.', c.rule && ` The rule our agents used: “${c.rule}”`),
    c.byAnalyst && el('p', { class: 'fine' }, c.lookupInLog ? 'Double-checked: the answer says it used this trial, and Meko’s call log shows the lookup.' : 'Warning: the call log does not show this lookup, so a person should check.')))
}

/** The plain sentence large, and the figures in brackets small, so a reader who doesn't know risk ratios can skip them. */
function say(text: string): HTMLElement[] {
  const m = text.match(/^(.*?) \((risk ratio|odds ratio)([^)]*)\)(.*)$/)
  return m ? [el('p', { class: 'say' }, m[1] + m[4]), el('p', { class: 'fine' }, m[2][0].toUpperCase() + m[2].slice(1) + m[3])] : [el('p', { class: 'say' }, text)]
}

/** The earlier answer crossed out above the new one. When only the numbers moved, only the numbers are crossed out. */
function struck(before: HTMLElement[] | undefined, after: HTMLElement[]): HTMLElement[] {
  if (!before) return after
  const old = (e: HTMLElement) => el('p', { class: 'old' }, el('span', { class: 'skip' }, 'Earlier: '), el('s', {}, e.textContent!))
  const same = before[0].textContent === after[0].textContent
  return same && before[1] ? [after[0], old(before[1]), ...after.slice(1)] : [old(before[0]), ...after]
}

function card(a: Answer, fresh: boolean): HTMLElement {
  const st = standing(a), last = a.versions.at(-1)!, prev = a.versions.at(-2), started = !!state!.clock
  return el('article', { class: `card${fresh ? ' fresh' : ''}`, 'data-question': a.question },
    el('header', {}, el('h3', {}, a.asked), el('span', { class: `tag ${started ? st : 'first'}` }, started ? STANDING[st] : 'First answer')),
    ...struck(prev && say(prev.text), say(last.text)),
    weights(a), chart(a),
    a.corrections.length ? el('details', { open: '' }, el('summary', {}, 'Why did this answer change?'), ...why(a)) : null,
    el('details', {}, el('summary', {}, `See the ${a.evidence.length} trials and where we read them`),
      el('p', { class: 'fine' }, 'Source: ', paper(a.source.doi, a.source.title), ` (${a.source.year}), ${a.evidence[0].readWhere}. ${a.note}`),
      el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Trials' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Trial', `With ${a.treatment}`, 'Without it', 'Status'].map((h) => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, ...a.evidence.map((e) => el('tr', {}, el('td', {}, paper(e.doi, e.study)), el('td', {}, `${e.events1} of ${e.total1}`), el('td', {}, `${e.events2} of ${e.total2}`), el('td', {}, e.withdrawn ? el('span', { class: 'tag withdrawn' }, `Withdrawn ${day(e.withdrawn.on)}`) : 'Not withdrawn')))))),
      el('p', { class: 'fine' }, `Numbers: ${a.outcome}. Read by a small AI (${a.evidence[0].model}), then checked against the source by code.`)))
}

function checkCard(c: Check): HTMLElement {
  const worst = (['withdrawn', 'concern', 'mismatch', 'unknown', 'clear'] as const).find((s) => c.sources.some((x) => x.status === s))!
  return el('article', { class: 'card' }, el('span', { class: `tag ${worst}` }, worst === 'withdrawn' ? 'Do not rely on this yet' : worst === 'concern' ? 'Read the notice first' : worst === 'mismatch' ? 'A link leads elsewhere' : worst === 'unknown' ? 'Some papers not found' : 'No withdrawals found'), el('p', { class: 'say' }, c.verdict),
    el('ul', { class: 'sources' }, ...c.sources.map((s) => el('li', {}, el('span', {}, el('span', { class: `tag ${s.status}` }, `${TAG[s.status]}${s.on ? ` ${day(s.on)}` : ''}`)),
      el('span', {}, s.title ?? s.cited), el('span', { class: 'fine' }, s.doi ? paper(s.doi) : 'No official record found', s.notice ? ' · ' : null, s.notice ? paper(s.notice, 'Official notice') : null, s.fromMemory ? ' · Known from a lesson another agent shared' : null, s.byTitle ? ' · Found by its title' : null, s.wrongLink ? ` · The link given (${s.wrongLink}) leads somewhere else` : null, s.status === 'mismatch' ? ' · The link leads to this paper, not the one named' : null)))))
}

const NAMES: Record<string, string> = { reader: 'Reader', analyst: 'Analyst', watcher: 'Watcher', corrector: 'Corrector', checker: 'Checker' }
function audit() {
  const s = state!, agents = Object.keys(NAMES).filter((a) => s.decisions.some((d) => d.agent === a))
  $('filters').replaceChildren(...['all', ...agents].map((a) => {
    const count = a === 'all' ? s.decisions.length : s.decisions.filter((d) => d.agent === a).length
    const b = el('button', { type: 'button', 'aria-pressed': String(a === agent), 'data-agent': a }, `${a === 'all' ? 'All' : NAMES[a]} (${count})`)
    b.onclick = () => { agent = a; audit(); $('filters').querySelector<HTMLElement>(`[data-agent=${a}]`)?.focus() }
    return b
  }))
  $('decisions').replaceChildren(...s.decisions.filter((d) => agent === 'all' || d.agent === agent).reverse().map((d) => el('li', {}, el('details', {},
    el('summary', {}, el('span', { class: 'num' }, String(d.n)), el('b', {}, NAMES[d.agent] ?? d.agent), el('span', {}, d.input, el('span', { class: 'out' }, d.output))),
    el('div', { class: 'body' }, el('p', {}, el('strong', {}, 'Why: '), d.reasoning), el('ol', {}, ...d.plan.map((p) => el('li', {}, p))),
      d.lookups.length ? el('p', { class: 'fine' }, `Looked up in Meko: ${d.lookups.map((l) => `${l.found} ${l.found === 1 ? 'result' : 'results'} (${l.tool})`).join(', ')}.`) : null)))))
}

function draw(before: State | null = null) {
  const s = state!, done = !!s.allClear
  const changed = s.answers.filter((a) => before && a.versions.length > (before.answers.find((b) => b.question === a.question)?.versions.length ?? 0))
  $('now').textContent = done ? `Up to date. Records checked on ${day(s.allClear!)}` : s.clock ? `It is now ${day(s.clock)}` : 'Before any withdrawal'
  if (before) {
    const names = [...new Set(changed.flatMap((a) => a.corrections.at(-1)!.withdrawals.map((w) => w.study)))].join(' and ')
    $('said').textContent = done ? `The Watcher checked all ${s.papers} papers again and found no more withdrawals.` : changed.length ? `The ${names} trial was withdrawn. ${changed.length} ${changed.length === 1 ? 'answer' : 'answers'} corrected, ${s.answers.length - changed.length} left alone.` : 'A paper was withdrawn, but no answer used it.'
  } else $('said').textContent = s.clock ? '' : `${s.answers.length} answers, built on ${s.papers} papers.`
  const next = $<HTMLButtonElement>('next')
  next.hidden = done; next.textContent = s.clock ? 'Show the next withdrawal' : 'Show the first withdrawal'; $('restart').hidden = !s.clock && !done
  $('answers').replaceChildren(...s.answers.map((a) => card(a, changed.includes(a)))); $('answers').setAttribute('aria-busy', 'false')
  $('checks').replaceChildren(...s.checks.map(checkCard))
  $('mode-note').textContent = backend.note
  $<HTMLButtonElement>('report').disabled = false
  audit()
  if (changed.length) document.querySelector(`[data-question="${changed[0].question}"]`)?.scrollIntoView({ block: 'start' })
}

/** Runs one action, showing that it is working and what went wrong if it fails. */
async function act(button: HTMLButtonElement | null, working: string, errorBox: HTMLElement, job: () => Promise<State>): Promise<boolean> {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('#next,#restart,#check-button')], label = button?.textContent ?? ''
  errorBox.hidden = true
  buttons.forEach((b) => { b.disabled = true })
  if (button) button.textContent = working
  const before = state
  try { state = await job(); if (button) button.textContent = label; draw(before); return true }
  catch (e) { errorBox.textContent = (e as Error).message; errorBox.hidden = false; if (button) button.textContent = label; return false }
  finally { buttons.forEach((b) => { b.disabled = false }) }
}

const next = $<HTMLButtonElement>('next'), restart = $<HTMLButtonElement>('restart'), text = $<HTMLTextAreaElement>('text')
next.onclick = async () => { if (!state) return begin(); await act(next, 'The agents are working…', $('case-error'), backend.next); if (next.hidden) restart.focus() }
restart.onclick = async () => { await act(restart, 'Starting again…', $('case-error'), backend.restart); $('said').textContent = `${state!.answers.length} answers, built on ${state!.papers} papers.`; next.focus() }
$('check-form').onsubmit = async (e) => {
  e.preventDefault()
  if (!text.value.trim()) { $('check-error').textContent = 'Paste an answer first, or try the example.'; $('check-error').hidden = false; text.focus(); return }
  if (await act($<HTMLButtonElement>('check-button'), 'Checking the official records…', $('check-error'), () => backend.check(text.value, (done, of) => { $('check-button').textContent = `Checked ${done} of ${of} papers…` }))) $('checks').firstElementChild?.scrollIntoView({ block: 'nearest' })
}
$('sample').onclick = () => {
  text.value = 'Example answer from a chatbot: Vaginal progesterone lowers the chance of an early birth in twin pregnancies with a short cervix.\n\nSources:\n1. El-Refaie W, et al. Vaginal progesterone for prevention of preterm labor in asymptomatic twin pregnancies with sonographic short cervix. Arch Gynecol Obstet, 2016.\n2. An earlier trial in high-risk pregnancies: https://doi.org/10.1007/s00404-009-1351-2\n3. A trial that found no clear benefit in twins overall: https://doi.org/10.1002/uog.9093'
  text.focus()
}
$('report').onclick = () => { if (state) window.open(URL.createObjectURL(new Blob([reportHtml(state)], { type: 'text/html' })), '_blank') }

async function begin() {
  const ok = await act(null, '', $('case-error'), backend.start)
  if (!ok) { $('now').textContent = 'The answers did not load'; next.textContent = 'Try again'; next.disabled = false }
  else draw()
}
let wide = innerWidth >= 640
addEventListener('resize', () => { if (state && wide !== innerWidth >= 640) { wide = !wide; draw() } })
void begin()
