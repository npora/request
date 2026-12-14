import { it, expect, vi } from 'vitest'
import { createClient } from '../src/client'
import { createRequestScope } from '../src/scope'
import { createVueUseRequestScope } from '../src/vue'
import { createReactUseRequestScope } from '../src/react'

it('aborts concurrent work and rejects later runs without affecting another scope', async () => {
  const scope = createRequestScope()
  const other = createRequestScope()
  const calls = vi.fn((_signal: AbortSignal) => new Promise<void>(() => {}))
  const first = scope.run(calls)
  const second = scope.run(calls)
  scope.abort('left page')
  scope.abort('again')
  for (const task of [first, second, scope.run(calls)]) {
    await expect(task).rejects.toMatchObject({ code: 'ABORT_ERROR', cause: 'left page' })
  }
  expect(calls.mock.calls).toEqual([[scope.signal], [scope.signal]])
  expect(await other.run(signal => signal.aborted)).toBe(false)
})

it('forwards cancellation to a client without retaining the completed task listeners', async () => {
  const scope = createRequestScope()
  const remove = vi.spyOn(scope.signal, 'removeEventListener')
  expect(await scope.run(async () => 42)).toBe(42)
  const failure = new Error('task')
  await expect(scope.run(() => { throw failure })).rejects.toBe(failure)
  await expect(scope.run(async () => { throw failure })).rejects.toBe(failure)
  expect(remove).toHaveBeenCalledTimes(3)
  const stopped = vi.fn()
  let started!: () => void
  const ready = new Promise<void>(resolve => { started = resolve })
  const client = createClient({
    fetch: (_, init) => new Promise<Response>((_, reject) => {
      init!.signal!.addEventListener('abort', () => { stopped(); reject(new Error('transport stopped')) })
      started()
    })
  })
  const task = scope.run(signal => client.get('https://example.invalid/', { signal }))
  await ready
  scope.abort()
  await expect(task).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  expect(stopped).toHaveBeenCalledOnce()
})

it('does not deliver late results after synchronous cancellation', async () => {
  const scope = createRequestScope()
  await expect(scope.run(() => {
    scope.abort()
    return Promise.reject(new Error('late failure'))
  })).rejects.toMatchObject({ code: 'ABORT_ERROR' })
})

it('Vue binds each scope to its own disposal and rejects setup without a lifetime', () => {
  const disposals: (() => void)[] = []
  let active = false
  const useScope = createVueUseRequestScope({
    getCurrentScope: () => active, onScopeDispose: stop => disposals.push(stop)
  })
  expect(useScope).toThrow(expect.objectContaining({ code: 'CONFIG_ERROR' }))
  active = true
  const one = useScope()
  const two = useScope()
  disposals[0]!()
  expect(one.signal.aborted).toBe(true)
  expect(two.signal.aborted).toBe(false)
})

it('React effect replays renew a lifetime without reviving previous tasks', async () => {
  let mount!: () => () => void
  const useScope = createReactUseRequestScope({
    useState: init => [init(), undefined],
    useEffect: setup => { mount = setup }
  })
  const scope = useScope()
  const stop = mount()
  const old = scope.signal
  stop()
  const unmount = mount()
  expect(old.aborted).toBe(true)
  expect(scope.signal).not.toBe(old)
  stop()
  expect(await scope.run(signal => signal.aborted)).toBe(false)
  unmount()
  await expect(scope.run(() => 'late')).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  mount()
  scope.abort()
  expect(scope.signal.aborted).toBe(true)
})

it('React preserves manual cancellation before the first passive effect runs', () => {
  let mount!: () => () => void
  const scope = createReactUseRequestScope({
    useState: init => [init(), undefined],
    useEffect: setup => { mount = setup }
  })()
  scope.abort('component no longer active')
  const dispose = mount()
  expect(scope.signal.aborted).toBe(true)
  dispose()
})
