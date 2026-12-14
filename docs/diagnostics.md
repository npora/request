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
