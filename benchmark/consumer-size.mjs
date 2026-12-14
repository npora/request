import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build, version as bundlerVersion } from 'esbuild'
import { measurementMetadata } from './provenance.mjs'
import { summarizeBrowserBundle } from './browser-bundle.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const scenarios = {
  'scope': "export { createRequestScope } from '@npora/request/scope'",
  'vue': "export { createVueUseRequestScope } from '@npora/request/vue'",
  'react': "export { createReactUseRequestScope } from '@npora/request/react'",
  'offline': "export { offlinePlugin } from '@npora/request/offline'",
  'diagnostics': "export { diagnosticsPlugin } from '@npora/request/diagnostics'",
  'resumable': "export { uploadResumable, downloadResumable } from '@npora/request/resumable'",
  'lite: JSON': `
    import { requestJSON } from '@npora/request/lite'
    export const load = () => requestJSON('https://api.example.com/users/1')
  `,
  'schema errors only': `
    export { toFormErrors } from '@npora/request/schema-errors'
  `,
  'root: basic': `
    import { createClient } from '@npora/request'
    export const api = createClient({ baseURL: 'https://api.example.com' })
    export const load = () => api.get('/users/1')
  `,
  'core: basic': `
    import { createClient } from '@npora/request/core'
    export const api = createClient({ baseURL: 'https://api.example.com' })
    export const load = () => api.get('/users/1')
  `,
  'core + retry': `
    import { createClient } from '@npora/request/core'
    import { retryPlugin } from '@npora/request/plugins/retry'
    export const api = createClient({ baseURL: 'https://api.example.com' })
      .use(retryPlugin({ retries: 2 }))
    export const load = () => api.get('/users/1')
  `,
  'core + cache': `
    import { createClient } from '@npora/request/core'
    import { cachePlugin } from '@npora/request/plugins/cache'
    export const api = createClient({
      baseURL: 'https://api.example.com',
      extensions: { cache: { enabled: true } }
    }).use(cachePlugin())
    export const load = () => api.get('/users/1')
  `,
  'core + memory cache': `
    import { createClient } from '@npora/request/core'
    import { memoryCachePlugin } from '@npora/request/plugins/memory-cache'
    export const api = createClient({
      baseURL: 'https://api.example.com',
      fetchOptions: { credentials: 'omit' },
      extensions: { memoryCache: { enabled: true } }
    }).use(memoryCachePlugin())
    export const load = () => api.get('/users/1')
  `,
  'root: retry + cache': `
    import { createClient, retryPlugin, cachePlugin } from '@npora/request'
    export const api = createClient({
      baseURL: 'https://api.example.com',
      extensions: { cache: { enabled: true } }
    }).use(retryPlugin({ retries: 2 })).use(cachePlugin())
    export const load = () => api.get('/users/1')
  `,
  'core + retry + cache': `
    import { createClient } from '@npora/request/core'
    import { retryPlugin } from '@npora/request/plugins/retry'
    import { cachePlugin } from '@npora/request/plugins/cache'
    export const api = createClient({
      baseURL: 'https://api.example.com',
      extensions: { cache: { enabled: true } }
    }).use(retryPlugin({ retries: 2 })).use(cachePlugin())
    export const load = () => api.get('/users/1')
  `
}

const results = {}
const splitResults = {}

for (const [name, source] of Object.entries(scenarios)) {
  const bundle = await build({
    stdin: {
      contents: source,
      resolveDir: root,
      sourcefile: 'consumer-entry.js',
      loader: 'js'
    },
    bundle: true,
    minify: true,
    treeShaking: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2020',
    outfile: 'consumer-bundle.js',
    metafile: true,
    write: false,
    logLevel: 'silent'
  })
  const output = bundle.outputFiles?.[0]?.contents

  assert.ok(output, `No bundle produced for ${name}`)
  assert.ok(
    bundle.metafile?.outputs['consumer-bundle.js'],
    `No bundle metadata produced for ${name}`
  )

  const splitBundle = await build({
    stdin: {
      contents: source, resolveDir: root,
      sourcefile: 'consumer-entry.js', loader: 'js'
    },
    bundle: true, minify: true, treeShaking: true,
    platform: 'browser', format: 'esm', target: 'es2020',
    splitting: true, outdir: 'consumer-split',
    metafile: true, write: false, logLevel: 'silent'
  })
  splitResults[name] = summarizeBrowserBundle(splitBundle)

  results[name] = {
    bytes: output.byteLength,
    gzipBytes: gzipSync(output, { level: 9 }).byteLength,
    inputFiles: Object.keys(bundle.metafile.inputs).length,
    contributions: Object.entries(bundle.metafile.outputs['consumer-bundle.js'].inputs)
      .map(([path, input]) => ({ path, bytesInOutput: input.bytesInOutput }))
      .sort((a, b) => b.bytesInOutput - a.bytesInOutput)
  }
}

const report = {
  schemaVersion: 3,
  ...measurementMetadata(),
  generatedAt: new Date().toISOString(),
  bundler: 'esbuild',
  bundlerVersion,
  gzipLevel: 9,
  platform: 'browser',
  format: 'esm',
  target: 'es2020',
  results,
  splitResults
}

console.table(Object.fromEntries(Object.entries(results).map(
  ([name, { contributions: _contributions, ...summary }]) => [name, summary]
)))

console.table(Object.fromEntries(Object.entries(splitResults).map(
  ([name, result]) => [name, {
    initialGzipBytes: result.initial.gzipBytes,
    lazyGzipBytes: result.lazy.gzipBytes,
    totalGzipBytes: result.total.gzipBytes,
    files: result.total.files
  }]
)))

const args = process.argv.slice(2)

if (args[0] === '--') {
  args.shift()
}

const outputIndex = args.indexOf('--output')

if (outputIndex !== -1) {
  assert.equal(outputIndex, 0, 'Usage: consumer-size.mjs [--output path]')
  assert.equal(args.length, 2, 'Usage: consumer-size.mjs [--output path]')
  const outputPath = resolve(args[1])

  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`)
  console.log(`Consumer size report: ${outputPath}`)
} else {
  assert.equal(args.length, 0, 'Usage: consumer-size.mjs [--output path]')
}
