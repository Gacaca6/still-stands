/** Builds the hosted page into a folder: the same files the server gives, with the recorded run. Usage: node tools/build-site.ts <folder> */
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FILES, siteFile } from '../app/src/site.ts'

const out = process.argv[2] ?? 'site'
await mkdir(out, { recursive: true })
for (const name of Object.keys(FILES)) await writeFile(join(out, name), (await siteFile(name, 'recorded'))!.data)
await copyFile(new URL('../app/web/recorded.json', import.meta.url), join(out, 'recorded.json'))
await writeFile(join(out, '.nojekyll'), '')
console.log(`Built ${Object.keys(FILES).length + 1} files in ${out}`)
