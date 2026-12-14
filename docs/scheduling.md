# Queue priorities and offline recovery

Use concurrency to limit logical requests and rate limiting to limit transport
attempts. Each plugin keeps a separate queue per key. The default key is the
resolved request origin. Priorities change the order of pending work only.

```ts
import { createClient } from '@npora/request/core'
import { concurrencyPlugin } from '@npora/request/plugins/concurrency'
import { rateLimitPlugin } from '@npora/request/plugins/rate-limit'
import { offlinePlugin } from '@npora/request/offline'

const api = createClient({ baseURL: '/api' })
  .use(offlinePlugin({ timeout: 15_000, maxQueue: 50 }))
  .use(concurrencyPlugin({ maxConcurrent: 4, maxQueue: 100 }))
  .use(rateLimitPlugin({ maxRequests: 10, interval: 1000 }))

const controller = new AbortController()
const profile = await api.get('/profile', {
  signal: controller.signal,
  totalTimeout: 25_000,
  extensions: {
    concurrency: { priority: 'high' },
    rateLimit: { priority: 'high' }
  }
})
```

## Queue order

Set either priority independently to `'high'`, `'normal'` (default) or
`'low'`. Use high for a user action and low for background refreshes.
Equal priorities remain FIFO. A high priority item never interrupts work in
progress, evicts a queued item, bypasses capacity, or skips a shared
`Retry-After` cooldown. A full queue rejects new arrivals regardless of
priority. A sustained stream of high priority requests can delay background
work. Use finite `queueTimeout` values and distinct keys for independent budgets.

Each admission queue uses a linked list with a tail per lane. Appending,
cancelling and admitting one queued item take constant time. An invalid
priority on an enabled queue fails with `CONFIG_ERROR` at that plugin's hook.
See [request options](./configuration.md) for overrides.

## Waiting for connectivity

Install `offlinePlugin()` only on clients that should wait before dispatch.
The plugin runs at request hook priority 1000, ahead of the built-in
concurrency and cache hooks. Requests can therefore wait even if a cache
entry exists. A separate client without this plugin can serve local data
immediately. Request interceptors run before this hook.

| Option | Default | Meaning |
| --- | --- | --- |
| `timeout` | 30000 | Maximum wait in milliseconds, an integer from 0 to 2147483647. Zero rejects offline reads immediately. |
| `maxQueue` | 100 | Pending reads per client. Zero disables waiting. |
| `isOnline` | `() => globalThis.navigator?.onLine !== false` | Synchronous boolean hint. A positive hint cannot guarantee reachability. |
| `target` | `globalThis` | Event target emitting `online`. In non-browser runtimes supply an EventTarget when using a custom connectivity hint. |

When offline, only GET, HEAD and OPTIONS can wait. POST, PUT, PATCH,
DELETE and QUERY reject with `NETWORK_ERROR` before transport. When the
target dispatches `online`, the plugin checks connectivity again and resumes
pending reads through the remaining hooks. An event while still offline has no
effect. One listener serves all pending reads for a client and is detached
when its queue empties.

The queue lives in memory. No request survives a reload. The plugin never
replays a request already sent. A separate retry plugin can still handle
transport failures according to its configured policy.

| Condition | Error code |
| --- | --- |
| Wait expires or a shorter `totalTimeout` expires | `TIMEOUT_ERROR` |
| Offline queue full | `CONCURRENCY_LIMIT` |
| Signal aborted or `api.unuse('offline')` during a wait | `ABORT_ERROR` |
| Invalid options, connectivity check failure or unavailable event subscription | `CONFIG_ERROR` |

Use an AbortController tied to the current session. Abort before logout or
account changes so a queued request cannot resume with stale credentials.
The plugin cannot detect application session changes itself.
