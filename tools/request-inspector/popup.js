import { collect } from './collect.js'

const zh = navigator.language.startsWith('zh')
const output = document.querySelector('#result')
const button = document.querySelector('#refresh')
button.textContent = zh ? '重新读取' : 'Refresh'
document.querySelector('#note').textContent = zh
  ? '仅当前网页最近 100 条 Fetch 与 XHR。状态未知显示 ?。不读取地址、请求头或正文。'
  : 'Last 100 Fetch and XHR timings on this page. Unknown status appears as ?. No URLs, headers or bodies.'
button.onclick = async () => {
  button.disabled = true
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: collect })
    const times = result.map(item => item.ms).sort((a,b) => a-b)
    output.textContent = times.length
      ? ['P95 = ' + times[Math.ceil(times.length * .95) - 1] + ' ms',
        ...result.map(({ type, status, ms }) => [type, status || '?', ms + ' ms'].join('\t'))].join('\n')
      : (zh ? '尚无可用记录。' : 'No entries available.')
  } catch {
    output.textContent = zh ? '请打开允许访问的普通网页。' : 'Open a supported web page.'
  } finally {
    button.disabled = false
  }
}
button.onclick()
