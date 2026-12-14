import { createServer } from 'node:http'
import { writeFileSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { runConcurrent } from '../harness.ts'
import { createClient } from '@npora/request/core'
import axios from 'axios'
import ky from 'ky'
import { ofetch } from 'ofetch'
import got from 'got'
import { request } from 'undici'
import superagent from 'superagent'
import nodeFetch from 'node-fetch'
import wretch from 'wretch'
import openapi from 'openapi-fetch'
import { createAlova } from 'alova'
import adapterFetch from 'alova/fetch'
const payload = { name: 'Ada', active: true },
  expected = { ok: true },
  counts = { GET: 0, POST: 0 }
const server = createServer(async (req, res) => {
  assert.equal(req.url, '/users')
  counts[req.method]++
  if (req.method === 'POST') {
    let raw = ''
    for await (const s of req) raw += s
    assert.match(req.headers['content-type'], /application\/json/)
    assert.deepEqual(JSON.parse(raw), payload)
  }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(expected))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const baseURL = 'http://127.0.0.1:' + server.address().port,
  url = baseURL + '/users'
const np = createClient({ baseURL }),
  ax = axios.create({ baseURL, proxy: false, adapter: 'http' })
const open = openapi({ baseUrl: baseURL })
const al = createAlova({
  baseURL,
  requestAdapter: adapterFetch(),
  responded: (r) => r.json(),
  cacheFor: 0,
  shareRequest: false,
})
const jsonOpts = (post) =>
  post
    ? {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }
    : undefined
const clients = {
  fetch: (p) => fetch(url, jsonOpts(p)).then((r) => r.json()),
  '@npora/request': (p) =>
    p ? np.post('/users', { json: payload }) : np.get('/users'),
  axios: (p) =>
    (p ? ax.post('/users', payload) : ax.get('/users')).then((r) => r.data),
  ky: (p) =>
    ky(url, {
      retry: 0,
      timeout: false,
      ...(p ? { method: 'post', json: payload } : {}),
    }).json(),
  ofetch: (p) =>
    ofetch(url, { retry: 0, ...(p ? { method: 'POST', body: payload } : {}) }),
  got: (p) =>
    got(url, {
      retry: { limit: 0 },
      ...(p ? { method: 'POST', json: payload } : {}),
    }).json(),
  undici: (p) => request(url, jsonOpts(p)).then((r) => r.body.json()),
  superagent: (p) =>
    (p ? superagent.post(url).send(payload) : superagent.get(url)).then(
      (r) => r.body,
    ),
  'node-fetch': (p) => nodeFetch(url, jsonOpts(p)).then((r) => r.json()),
  wretch: (p) => (p ? wretch(url).post(payload) : wretch(url).get()).json(),
  'openapi-fetch': (p) =>
    (p ? open.POST('/users', { body: payload }) : open.GET('/users')).then(
      (r) => r.data,
    ),
  alova: (p) => (p ? al.Post('/users', payload) : al.Get('/users')).send(),
}
const names = Object.keys(clients)
const rounds = names.length,
  n = 800,
  warm = 100,
  concurrency = 32
const report = {
  node: process.version,
  versions: Object.fromEntries(
    Object.keys(JSON.parse(readFileSync('package.json')).dependencies).map(
      (name) => [
        name,
        JSON.parse(readFileSync('node_modules/' + name + '/package.json'))
          .version,
      ],
    ),
  ),
  rounds,
  n,
  warm,
  concurrency,
  counts,
  runs: {},
  summary: {},
}
const median = (arr) => {
  arr.sort((a, b) => a - b)
  const middle = Math.floor(arr.length / 2)
  return arr.length % 2 ? arr[middle] : (arr[middle - 1] + arr[middle]) / 2
}
try {
  for (const method of ['GET', 'POST']) {
    const data = (report.runs[method] = Object.fromEntries(
      names.map((k) => [k, []]),
    ))
    for (let i = 0; i < rounds; i++) {
      for (const name of [...names.slice(i), ...names.slice(0, i)]) {
        const op = async () =>
          assert.deepEqual(await clients[name](method === 'POST'), expected)
        const before = counts[method]
        await runConcurrent(warm, concurrency, op, 1)
        const result = await runConcurrent(n, concurrency, op, n)
        assert.equal(counts[method] - before, n + warm, name)
        data[name].push(result)
      }
    }
    const table = (report.summary[method] = {})
    for (const name of names) {
      const runs = data[name]
      table[name] = {
        rps: Math.round(median(runs.map((x) => x.operationsPerSecond))),
        p95: +median(runs.map((x) => x.latencyMs.p95)).toFixed(2),
      }
    }
    console.log(method, table, counts)
    writeFileSync('http.json', JSON.stringify(report, null, 2))
  }
} finally {
  server.closeAllConnections()
  server.close()
}
