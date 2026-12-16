# Request diagnostics

Use this optional entry point for a short summary of each settled pipeline.
It works without a tracing SDK. The library keeps no event history.

```ts
import { createClient } from '@npora/request/core'
import { diagnosticsPlugin } from '@npora/request/diagnostics'

const api = createClient().use(diagnosticsPlugin(event => {
  const { durationMs, method, status, retries, cacheHit, errorCode } = event
  console.log({ durationMs, method, status, retries, cacheHit, errorCode })
}))
await api.get('/catalog')
api.unuse('diagnostics')
```

Each event also includes background and rateLimitWaitMs. The retry count includes
scheduled retries cancelled during backoff. The elapsed time ends when the pipeline
settles, before the consumer finishes reading a stream. The observer receives no
URL, headers, body or error message. The event reflects the final error after asynchronous error interceptors and fallback processing. A failure with no known code is reported
as UNKNOWN. Failures before the pipeline starts produce no event. A detached
observer must bound its own queues. Neither a rejection nor a slow callback
promise changes the request result.

## Read a RequestDiagnostic

| Field | Interpretation |
| --- | --- |
| `method` | Configured HTTP method, defaulting to GET. |
| `durationMs` | Nonnegative elapsed pipeline time in milliseconds. |
| `retries` | Retry decisions. A value of zero covers the original attempt. |
| `cacheHit` | The pipeline marked this request as a cache hit. |
| `background` | Work dispatched in the background, such as a cache refresh. |
| `rateLimitWaitMs` | Accumulated time waiting for rate-limit admission. |
| `status` | Optional HTTP status from a recognized request error or the response. |
| `errorCode` | Final request error code, `UNKNOWN` for an unclassified failure, or undefined on success. |

When migrating to 2.1, compare the event with the result after error mapping.
A recovered request can succeed after failed attempts. Count final failures
with `errorCode` and track retry pressure separately with `retries`.
