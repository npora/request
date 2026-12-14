import { chromium } from '@playwright/test'
import { createServer } from 'node:http'
import { build } from 'esbuild'
import { writeFileSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { entries } = JSON.parse(readFileSync('size.json'))
delete entries.root
delete entries.retry
entries.fetch =
  "export const load=()=>fetch('https://example.com/users').then(r=>r.json())"
const names = Object.keys(entries),
  bundles = new Map()
for (const [name, code] of Object.entries(entries)) {
  const contents = code
    .replaceAll('https://example.com/users', '/users')
    .replaceAll("'https://example.com'", 'location.origin')
  const out = await build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    minify: true,
    treeShaking: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2020',
    write: false,
  })
  bundles.set('/' + name + '.js', out.outputFiles[0].contents)
}
let count = 0
const server = createServer((req, res) => {
  if (req.url === '/users') {
    count++
    res.writeHead(200, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    })
    res.end('{"ok":true}')
  } else if (bundles.has(req.url)) {
    res.writeHead(200, { 'content-type': 'text/javascript' })
    res.end(bundles.get(req.url))
  } else {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<!doctype html><title>Request comparison</title>')
  }
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const browser = await chromium.launch({ ...(process.env.CI ? {} : { channel: 'chrome' }) })
try {
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:' + server.address().port)
  const rounds = names.length,
    n = 180,
    warm = 30,
    concurrency = 6
  const data = Object.fromEntries(names.map((k) => [k, []]))
  for (let round = 0; round < rounds; round++) {
    for (const name of [...names.slice(round), ...names.slice(0, round)]) {
      const pre = count
      const result = await page.evaluate(
        async ({ name, n, warm, concurrency }) => {
          const { load } = await import('/' + name + '.js')
          async function run(q) {
            let issued = 0
            const times = []
            const start = performance.now()
            await Promise.all(
              Array.from({ length: concurrency }, async () => {
                while (issued++ < q) {
                  const t = performance.now()
                  const res = await load()
                  if (res?.ok !== true) throw Error(name + ' invalid')
                  times.push(performance.now() - t)
                }
              }),
            )
            const rps = (q * 1000) / (performance.now() - start)
            return {
              rps,
              p95: times.sort((a, b) => a - b)[Math.ceil(q * 0.95) - 1],
            }
          }
          await run(warm)
          return run(n)
        },
        { name, n, warm, concurrency },
      )
      assert.equal(count - pre, n + warm, name)
      data[name].push(result)
    }
  }
  const summary = {}
  for (const name of names)
    summary[name] = Object.fromEntries(
      ['rps', 'p95'].map((k) => [
        k,
        +data[name]
          .map((r) => r[k])
          .sort((a, b) => a - b)[Math.floor(rounds / 2)]
          .toFixed(2),
      ]),
    )
  console.log(browser.version(), summary, count)
  writeFileSync(
    'browser.json',
    JSON.stringify(
      {
        version: browser.version(),
        summary,
        rounds,
        n,
        warm,
        concurrency,
        count,
        data,
      },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
  server.close()
}
