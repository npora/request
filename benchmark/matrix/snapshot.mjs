import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const inputs = process.argv.slice(2)
assert.equal(new Set(inputs).size, 3)
const runs = inputs.map(dir => {
  const read = file => JSON.parse(readFileSync(join(dir, file + '.json')))
  return { meta: read('metadata'), http: read('http'), browser: read('browser'), size: read('size') }
}).sort((a,b) => a.meta.measuredAt.localeCompare(b.meta.measuredAt))
assert.equal(runs.length, 3)
const { meta, http, browser, size } = runs[0]
const methods = ({ rounds, concurrency, warm, n }) => ({ rounds, concurrency, warm, n })
for (const run of runs) {
  for (const key of ['source', 'runtime', 'provenance', 'tarballSha256', 'fixtureSha256']) {
    assert.deepEqual(run.meta[key], meta[key])
  }
  assert.equal(run.meta.source, '@npora/request@' + run.http.versions['@npora/request'])
  assert.deepEqual(run.http.versions, http.versions)
  assert.deepEqual(run.size.results, size.results)
  assert.equal(run.browser.version, browser.version)
  assert.deepEqual(methods(run.http), methods(http))
  assert.deepEqual(methods(run.browser), methods(browser))
}
assert.equal(new Set(runs.map(run => run.meta.measuredAt)).size, 3)
const clients = Object.keys(http.summary.GET).map(name => ({
  name, version: http.versions[name],
  nodeGet: runs.map(run => run.http.summary.GET[name].rps),
  nodePost: runs.map(run => run.http.summary.POST[name].rps),
  chromeGet: browser.summary[name] && runs.map(run => run.browser.summary[name].rps),
  gzipBytes: size.results[name]?.gzip
})).sort((a,b) => Number(b.name === '@npora/request') - Number(a.name === '@npora/request'))
console.log(JSON.stringify({
  date: meta.measuredAt.slice(0,10),
  candidate: { ...meta.provenance, manifestVersion: meta.package.version,
    tarballSha256: meta.tarballSha256, fixtureSha256: meta.fixtureSha256 },
  environment: { ...meta.runtime, chrome: browser.version, esbuild: http.versions.esbuild },
  runs: runs.map(run => run.meta.measuredAt),
  methods: { http: methods(http), browser: methods(browser) },
  notes: ['Three loopback medians per metric, requests per second. No WAN predictions.',
    'Published npm tarball, core GET entry. Shared local machine, background tasks may affect results.',
    'Undici request(), Axios HTTP adapter in Node. Missing fields were not measured. Browser bundle gzip level 9.'],
  clients
}, null, 2))
