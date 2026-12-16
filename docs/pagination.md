# Pull-based JSON pagination

Use `paginate` with a core client for GET endpoints. The first request starts
on the first pull. Each later pull computes the next token and fetches one
page. Stopping the loop early prevents further requests.

```ts
import { createClient } from '@npora/request/core'
import { paginate } from '@npora/request/pagination'

type Page = { rows: string[], nextPage?: number }
const api = createClient({ baseURL: '/api' })
const controller = new AbortController()

for await (const page of paginate<Page>(api, '/users', {
  pageSize: 100,
  maxPages: 20,
  signal: controller.signal,
  request: { query: { active: true }, totalTimeout: 5000 },
  getNextPage: page => page.nextPage
})) {
  console.log(page.rows)
}
```

Call `controller.abort()` to cancel an in-flight request, for example when
leaving a view. A cancelled request rejects with the core cancellation
error. A paused generator checks cancellation when resumed. A `break`
while processing a page closes the iterator without a background fetch.

## Cursor example

```ts
type Batch = { rows: string[], nextCursor: string | null }

const batches = paginate<Batch, string, string[]>(api, '/events', {
  initialPage: null,
  pageParam: 'cursor',
  pageSizeParam: 'limit',
  pageSize: 50,
  getNextPage: batch => batch.nextCursor,
  getItems: batch => batch.rows
})
for await (const rows of batches) console.log(rows.length)
```

The generic parameters are the incoming page type, the token type and the
yielded value type. Mapping to an array yields one array per page.

| Option | Default | Behavior |
| --- | --- | --- |
| `initialPage` | `1` | Set to `0` for zero-based pages or `null` to omit the first cursor. |
| `pageParam` | `page` | Query key for page numbers or cursors. |
| `pageSize` | omitted | Optional positive safe integer. |
| `pageSizeParam` | `pageSize` | Query key for page size, distinct from the token key. |
| `maxPages` | `1000` | Positive safe integer. Stops normally at this many pages. |
| `getNextPage(page, index)` | required | Synchronous function. Return null or undefined to stop. Zero and empty strings remain valid tokens. |
| `getItems(page, index)` | identity | Optional synchronous projection. Both callbacks receive the original page and zero-based index. |
| `request` | omitted | Per-page GET options including query filters, schema, headers, timeouts and plugin settings. |
| `signal` | omitted | AbortSignal for the iteration and each request. |

Tokens must be strings or finite numbers. Repeating a serialized token,
including a cycle such as 1 → 2 → 1, rejects with `CONFIG_ERROR` before
the duplicate request. The iterator keeps token keys up to the page limit.
Use plain endpoint URLs and pass filters in `request.query` to avoid
duplicating pagination keys. A timeout applies to each request separately.

Pagination clears inherited request bodies and rejects HTTP failures by
default, even if the shared client accepts them. Set `request.validateStatus`
or `request.throwHttpErrors` on the loop to accept another status policy.

On the first pull, invalid pagination options reject with `CONFIG_ERROR`
before dispatch. Supply distinct nonempty string keys, positive integer
limits, a callable `getNextPage`, and a function if specifying `getItems`.

## Keep account and view cancellation together

A loop signal overrides a client-default signal. Compose them before
starting iteration when both lifetimes matter.

```ts
const signal = AbortSignal.any([accountSignal, viewSignal])
for await (const page of paginate<Page>(api, '/users', {
  signal,
  getNextPage: page => page.nextPage
})) {
  render(page.rows)
}
```

The iterator calls `getNextPage` only when the consumer asks for another
page below the limit. An empty row array alone does not stop iteration.
Setting `initialPage: null` suppresses a cursor inherited from the client's
query defaults. The tokens `1` and `'1'` share the same cycle-detection key.
