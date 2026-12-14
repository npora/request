import { createRequestScope, type RequestScope } from '@npora/request/scope'
import { createVueUseRequestScope } from '@npora/request/vue'
import { createReactUseRequestScope } from '@npora/request/react'

declare const hooks: {
  useState<S>(init: S | (() => S)): [S, (value: S) => void]
  useEffect(setup: () => void | (() => void), deps: readonly unknown[]): void
}
declare const vue: {
  getCurrentScope(): object | undefined
  onScopeDispose(fn: () => void): void
}

const scopes: RequestScope[] = [
  createRequestScope(),
  createReactUseRequestScope(hooks)(),
  createVueUseRequestScope(vue)()
]
for (const scope of scopes) {
  const pending: Promise<Response> = scope.run(signal => fetch('/', { signal }))
  const immediate: Promise<boolean> = scope.run(signal => signal.aborted)
  void [pending, immediate]
  scope.abort('leaving')
  // @ts-expect-error the signal cannot be reassigned
  scope.signal = new AbortController().signal
  // @ts-expect-error run passes an AbortSignal, not an AbortController
  scope.run(controller => controller.abort())
}
// @ts-expect-error disposal alone cannot verify whether a Vue scope is active
createVueUseRequestScope({ onScopeDispose: vue.onScopeDispose })
// @ts-expect-error both React hooks are required
createReactUseRequestScope({ useState: hooks.useState })
