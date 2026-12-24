import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'

const root = new URL('../', import.meta.url)
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', woff2: 'font/woff2', svg: 'image/svg+xml', json: 'application/json' }
/** Every file the page may load. Nothing else in the project can be fetched. */
export const FILES: Record<string, string> = {
  'index.html': 'web/index.html', 'style.css': 'web/style.css', 'icon.svg': 'web/icon.svg', 'app.js': 'web/app.ts', 'start.js': 'web/start.js', 'refs.js': 'src/refs.ts', 'written.js': 'src/written.ts', 'report.js': 'src/report.ts', 'fetch.js': 'src/fetch.ts',
  'serif.woff2': 'web/serif.woff2', 'sans.woff2': 'web/sans.woff2',
}

/** Gives one page file, with TypeScript turned into plain JavaScript. `mode` tells the page whether a live Meko is behind it. */
export async function siteFile(name: string, mode: 'live' | 'recorded'): Promise<{ type: string; data: string | Buffer } | null> {
  const key = name || 'index.html'
  if (!Object.hasOwn(FILES, key)) return null
  const raw = await readFile(new URL(FILES[key], root)), type = TYPES[key.split('.').pop()!]
  if (key.endsWith('.js')) return { type, data: stripTypeScriptTypes(raw.toString()).replace(/(from\s+')(?:\.\.\/src\/|\.\/)([\w-]+)\.ts'/g, "$1./$2.js'") }
  if (key === 'index.html') return { type, data: raw.toString().replace('data-mode="live"', `data-mode="${mode}"`) }
  return { type, data: raw }
}
