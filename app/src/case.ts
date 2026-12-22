import { readFileSync } from 'node:fs'
import type { Measure, Model } from './stats/types.ts'

/** `key` holds the true figures. Only the tests use it, to score the Reader; the agents never see it. */
export interface Trial { study: string; doi: string; bias: string; key: [number, number, number, number] }
export interface Question { id: string; text: string; where: Record<string, string> }
export interface Case {
  id: string; treatment: string; outcome: string; measure: Measure; model: Model; note: string
  source: { doi: string; pmcid: string; where: string; title: string; year: number; prompt: string; rows?: string[] }
  trials: Trial[]; questions: Question[]
}
const load = <T>(path: string) => JSON.parse(readFileSync(new URL(`../data/${path}`, import.meta.url), 'utf8')) as T
export const loadCase = (id: string) => load<Case>(`cases/${id}.json`)
export const loadCases = () => ['twins', 'ivermectin'].map(loadCase)

/** What the Reader made of each row in a real run, so a new workspace needn't wait minutes for the model. `misread` keeps the readings the check refused. */
export interface Reading { row: string; counts: { events1: number; total1: number; events2: number; total2: number }; model: string; on: string; misread?: Reading['counts'][] }
export const loadReadings = () => load<Record<string, Reading>>('readings.json')
