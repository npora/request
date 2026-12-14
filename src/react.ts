import { createRequestScope, type RequestScope } from './scope'

function createLifetime() {
  let current = createRequestScope()
  let mountedBefore = false
  const scope: RequestScope = {
    get signal() { return current.signal },
    run: task => current.run(task),
    abort: reason => current.abort(reason)
  }
  return {
    scope,
    mount() {
      // React can disconnect and replay an effect without discarding hook state.
      if (mountedBefore) current = createRequestScope()
      mountedBefore = true
      return current.abort
    }
  }
}

/** Bind React once. Read the current signal inside effects or event handlers. */
export function createReactUseRequestScope({
  useState, useEffect
}: {
  useState<T>(init: () => T): readonly [T, unknown]
  useEffect(effect: () => () => void, deps: readonly []): void
}): () => RequestScope {
  return function useRequestScope() {
    const [lifetime] = useState(createLifetime)
    useEffect(lifetime.mount, [])
    return lifetime.scope
  }
}
