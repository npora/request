// Chrome injects this function alone. Keep it independent of module state.
export function collect() {
  return performance.getEntriesByType('resource')
    .filter(entry => ['fetch', 'xmlhttprequest'].includes(entry.initiatorType))
    .slice(-100)
    .map(entry => ({
      type: entry.initiatorType === 'fetch' ? 'Fetch' : 'XHR',
      ms: Math.round(entry.duration),
      status: entry.responseStatus || 0
    }))
}
