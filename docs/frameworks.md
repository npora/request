# Request lifetimes in Vue and React

Use one scope per component or session. Share a configured client and pass
the signal per call. These optional entry points use the lifecycle functions
provided by the app and never import a framework.

Install `@npora/request@^2.1` in the application. Import the Vue or React
helper from its own subpath and use the framework already installed in the
app. The examples use browser-relative URLs. For server rendering, supply
an absolute API origin and create a separate scope for each incoming request.

## Plain TypeScript

```ts
import { createClient } from '@npora/request/core'
import { createRequestScope } from '@npora/request/scope'

const api = createClient({ baseURL: '/api' })
const page = createRequestScope()
const users = page.run(signal => api.get<string[]>('/users', { signal }))
const roles = page.run(signal => api.get<string[]>('/roles', { signal }))
const result = Promise.allSettled([users, roles])
page.abort('route changed')
await result
```

- `scope.signal` can be passed directly to client methods, pagination or Fetch.
- `scope.run(task)` invokes the task immediately and returns a promise. On
  abort it stops waiting, even if the task ignores cancellation. Forward the
  signal to stop the underlying work. A later rejection remains observed.
- `scope.abort(reason?)` is idempotent. Subsequent runs reject without calling
  the task. Normal cancellation rejects with `ABORT_ERROR`. If you pass a
  RequestError as the reason, the library preserves it. Create a new scope
  for the next session. Cancellation cannot undo a write on the server.

## Vue 3

```ts
import { getCurrentScope, onScopeDispose } from 'vue'
import { createVueUseRequestScope } from '@npora/request/vue'

export const useRequestScope = createVueUseRequestScope({
  getCurrentScope, onScopeDispose
})
```

Call `const scope = useRequestScope()` synchronously in setup or inside
`effectScope().run()`. Vue aborts pending tasks on unmount or scope disposal.
Calls without an active scope throw `CONFIG_ERROR`. A cached component that
is deactivated can remain mounted. Cancel explicitly if the view should stop
work while inactive.

## React

```ts
import { useState, useEffect } from 'react'
import { createReactUseRequestScope } from '@npora/request/react'
import { requestJSON } from '@npora/request/lite'

const useRequestScope = createReactUseRequestScope({ useState, useEffect })

export function useProfile() {
  const scope = useRequestScope()
  const [name, setName] = useState('')
  useEffect(() => {
    const { signal } = scope
    void scope.run(s => requestJSON<{ name: string }>('/api/me', { signal: s }))
      .then(user => {
        if (!signal.aborted && user) setName(user.name)
      })
      .catch(error => {
        if (!signal.aborted) console.error(error)
      })
  }, [scope])
  return name
}
```

Bind the factory at module level. Call the hook at the top of the component
or custom hook. Read the signal inside a passive effect or an event handler.
React Strict Mode may clean up and replay effects. The scope handle stays
stable, while each replay gets a new signal. Capture the signal for the
current operation before awaiting a result and check it before updating UI.
Avoid starting writes on mount. To supersede a search when its inputs change,
create a separate plain scope inside that effect and abort it in cleanup.
