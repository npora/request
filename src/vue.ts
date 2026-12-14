import { RequestError } from './errors/RequestError'
import { createRequestScope, type RequestScope } from './scope'

/** Bind Vue once, then call useRequestScope during setup or inside an effect scope. */
export function createVueUseRequestScope({
  getCurrentScope, onScopeDispose
}: {
  getCurrentScope(): unknown
  onScopeDispose(dispose: () => void): void
}): () => RequestScope {
  return function useRequestScope() {
    if (!getCurrentScope()) {
      throw new RequestError('Request scope requires an active Vue scope', { code: 'CONFIG_ERROR' })
    }
    const scope = createRequestScope()
    onScopeDispose(() => scope.abort())
    return scope
  }
}
