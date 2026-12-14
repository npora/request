import { build, version } from 'esbuild'
import { gzipSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
const entries = {
  '@npora/request':
    "import {createClient} from '@npora/request/core'; const api=createClient({baseURL:'https://example.com'}); export const load=()=>api.get('/users')",
  axios:
    "import axios from 'axios'; const api=axios.create({baseURL:'https://example.com'}); export const load=()=>api.get('/users').then(r=>r.data)",
  ky: "import ky from 'ky';export const load=()=>ky('https://example.com/users',{retry:0,timeout:false}).json()",
  ofetch:
    "import {ofetch} from 'ofetch';export const load=()=>ofetch('https://example.com/users',{retry:0})",
  superagent:
    "import superagent from 'superagent';export const load=()=>superagent.get('https://example.com/users').then(r=>r.body)",
  wretch:
    "import wretch from 'wretch';export const load=()=>wretch('https://example.com/users').get().json()",
  'openapi-fetch':
    "import openapi from 'openapi-fetch';const api=openapi({baseUrl:'https://example.com'});export const load=()=>api.GET('/users').then(r=>r.data)",
  alova:
    "import {createAlova} from 'alova'; import adapterFetch from 'alova/fetch'; const api=createAlova({baseURL:'https://example.com',requestAdapter:adapterFetch(),responded:r=>r.json(),cacheFor:0,shareRequest:false});export const load=()=>api.Get('/users').send()",
}
entries.root = entries['@npora/request'].replace('/core', '')
entries.retry = entries['@npora/request'].replace(
  'export const load',
  "import {retryPlugin} from '@npora/request/plugins/retry';api.use(retryPlugin({retries:2}));export const load",
)
const report = { version, entries, results: {} }
for (const [name, contents] of Object.entries(entries)) {
  const out = await build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    minify: true,
    treeShaking: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2020',
    write: false,
    metafile: true,
  })
  const data = out.outputFiles[0].contents
  report.results[name] = {
    bytes: data.length,
    gzip: gzipSync(data, { level: 9 }).length,
  }
}
console.table(report.results)
writeFileSync('size.json', JSON.stringify(report, null, 2))
