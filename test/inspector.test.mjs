import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collect } from '../tools/request-inspector/collect.js'

test('inspector keeps timings only from the last 100 Fetch and XHR entries', t => {
  t.mock.method(performance, 'getEntriesByType', () => [
    ...Array.from({length: 101}, (_, duration) => ({ duration, initiatorType:'fetch', name: 'hidden', responseStatus: 200 })),
    { initiatorType:'img' }, { initiatorType:'xmlhttprequest', duration:2.7 }
  ])
  const entries = collect()
  assert.equal(entries.length, 100)
  assert.deepEqual(entries[0], {type:'Fetch',status:200,ms:2})
  assert.deepEqual(entries.at(-1), {type:'XHR',status:0,ms:3})
})

test('popup reports P95 and recovers when Chrome blocks page access', async () => {
  const elements = { '#result': {}, '#refresh': {}, '#note': {} }
  globalThis.document = { querySelector: key => elements[key] }
  globalThis.chrome = {
    tabs: { query: async () => [{ id: 5 }] },
    scripting: { executeScript: async ({target}) => {
      assert.equal(target.tabId, 5)
      return [{ result: [{type:'XHR', status:429, ms:210}] }]
    }}
  }
  try {
    await import('../tools/request-inspector/popup.js')
    await elements['#refresh'].onclick()
    assert.match(elements['#result'].textContent, /P95 = 210 ms/)
    globalThis.chrome.scripting.executeScript = async () => { throw new Error() }
    await elements['#refresh'].onclick()
    assert.doesNotMatch(elements['#result'].textContent, /P95/)
    assert.equal(elements['#refresh'].disabled, false)
  } finally {
    delete globalThis.document
    delete globalThis.chrome
  }
})
