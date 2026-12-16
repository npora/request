import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.url === '/') {
    res.setHeader('Content-Type', 'text/html')
    res.end('<!doctype html><title>Inspector fixture</title>')
    return
  }
  res.statusCode = req.url.startsWith('/xhr') ? 429 : 200
  res.end('synthetic-response')
})

const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: ['--enable-unsafe-extension-debugging'],
  ignoreDefaultArgs: ['--disable-extensions']
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const [page] = context.pages()
  const browser = await context.browser().newBrowserCDPSession()
  const { id } = await browser.send('Extensions.loadUnpacked', {
    path: fileURLToPath(new URL('../tools/request-inspector', import.meta.url))
  })
  await page.goto('http://127.0.0.1:' + server.address().port)
  await page.evaluate(async () => {
    const response = await fetch('/fetch?fixture=synthetic-key')
    await response.text()
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('GET', '/xhr')
      xhr.onload = resolve
      xhr.onerror = reject
      xhr.send()
    })
  })
  await page.waitForFunction(() => performance.getEntriesByType('resource')
    .filter(e => ['fetch','xmlhttprequest'].includes(e.initiatorType)).length === 2)
  const { targetInfos } = await browser.send('Target.getTargets', { filter: [{ type: 'tab' }] })
  assert.equal(targetInfos.length, 1)
  const [{ targetId }] = targetInfos
  await browser.send('Extensions.triggerAction', { id, targetId })
  const popupURL = 'chrome-extension://' + id + '/popup.html'
  let popup
  for (let attempt = 0; !popup && attempt < 50; attempt++) {
    const { targetInfos } = await browser.send('Target.getTargets')
    popup = targetInfos.find(target => target.url === popupURL)
    if (!popup) await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.ok(popup, 'Chrome did not open the action popup')
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId: popup.targetId })
  const result = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Popup evaluation timed out')), 5000)
    browser.on('Target.receivedMessageFromTarget', event => {
      if (event.sessionId !== sessionId) return
      const reply = JSON.parse(event.message)
      if (reply.id !== 1) return
      clearTimeout(timer)
      resolve(reply.result?.result?.value)
    })
  })
  await browser.send('Target.sendMessageToTarget', {
    sessionId, message: JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
      expression: `new Promise(resolve => {
        const timer = setInterval(() => {
          const text = document.querySelector('#result')?.textContent
          if (!text) return
          clearInterval(timer)
          resolve(text)
        }, 50)
      })`,
      awaitPromise: true, returnByValue: true
    }})
  })
  const output = await result
  assert.match(output, /^P95 = \d+ ms/)
  assert.match(output, /Fetch\t200\t\d+ ms/)
  assert.match(output, /XHR\t429\t\d+ ms/)
  assert.doesNotMatch(output, /synthetic|localhost|127\.0\.0\.1/)
  console.log('Inspector popup verified in Chromium with real Fetch and XHR')
} finally {
  await context.close()
  server.close()
}
