import type {
  InterceptorManager
} from '../interceptors/InterceptorManager'
import { type PluginHooks, runHooks } from '../interceptors/PluginHooks'
import type { Adapter, NporaResponse, RequestConfig } from '../types'
import {
  RequestError
} from '../errors'
import {
  validateRequestConfig
} from '../utils'
import { validateStandardSchemaValue } from '../utils/validateStandardSchema'
import { createTimeoutSignal } from '../utils/createTimeoutSignal'
import { throwIfAborted } from '../utils/createAbortError'
import { isPromiseLike } from '../utils/isPromiseLike'
import { MAX_TIMER_DELAY } from '../utils/maxTimerDelay'
import { normalizeURL } from '../utils/normalizeURL'
import { waitForSignal } from '../utils/waitForSignal'
import { RequestContext } from './RequestContext'
import { finalizeTotalTimeout, waitForRetry } from './lifecycleTiming'

export interface PipelineInterceptors {
  request: InterceptorManager<RequestConfig>
  response: InterceptorManager<NporaResponse>
  error: InterceptorManager<unknown>
}

/**
 * Coordinates the request lifecycle.
 *
 * Pipeline does not implement business features.
 */
export class Pipeline {
  constructor(
    private readonly adapter: Adapter,
    private readonly interceptors: PipelineInterceptors,
    private readonly hooks: PluginHooks
  ) {}

  execute<T = unknown>(
    config: RequestConfig,
    preserveRaw = true,
    background = false
  ): Promise<NporaResponse<T>> {
    const normalizedURL = normalizeURL(config.url)

    if (
      normalizedURL !== undefined &&
      normalizedURL !== config.url
    ) {
      config = {
        ...config,
        url: normalizedURL
      }
    }

    const totalTimeout = config.totalTimeout

    if (
      typeof totalTimeout === 'number' &&
      Number.isFinite(totalTimeout) &&
      totalTimeout > 0 &&
      totalTimeout <= MAX_TIMER_DELAY
    ) {
      let timeoutSignal

      try {
        timeoutSignal = createTimeoutSignal(
          config.signal,
          totalTimeout,
          `Request total timeout after ${totalTimeout}ms`
        )
      } catch (error) {
        return Promise.reject(new RequestError(
          'Failed to configure request totalTimeout',
          {
            code: 'CONFIG_ERROR',
            config,
            cause: error
          }
        ))
      }

      const effectiveConfig = {
        ...config,
        signal: timeoutSignal.signal
      }

      return waitForSignal(
        () => this.executeConfigured<T>(
          effectiveConfig,
          preserveRaw,
          background
        ),
        effectiveConfig
      ).then(
        response => finalizeTotalTimeout(response, timeoutSignal.clear),
        error => {
          timeoutSignal.clear()
          throw error
        }
      )
    }

    return this.executeConfigured<T>(config, preserveRaw, background)
  }

  private executeConfigured<T>(
    config: RequestConfig,
    preserveRaw: boolean,
    background: boolean
  ): Promise<NporaResponse<T>> {
    if (
      !config.schema &&
      !this.hooks.active &&
      !this.interceptors.request.active &&
      !this.interceptors.response.active &&
      !this.interceptors.error.active
    ) {
      try {
        const headers = validateRequestConfig(
          config,
          !!this.adapter.requestValidated
        )

        throwIfAborted(config)

        return this.adapter.requestValidated
          ? this.adapter.requestValidated<T>(
              config,
              headers!,
              preserveRaw
            )
          : this.adapter.request<T>(config)
      } catch (error) {
        return Promise.reject(error)
      }
    }

    return this.executeLifecycle<T>(config, preserveRaw, background)
  }

  private async executeLifecycle<T>(
    config: RequestConfig,
    preserveRaw: boolean,
    background: boolean
  ): Promise<NporaResponse<T>> {
    const context = new RequestContext<T>(
      config,
      preserveRaw ||
      this.hooks.hasRawResponseHooks ||
      this.interceptors.response.active,
      background
    )
    const headersRequired = !!this.adapter.requestValidated
    let validatedHeaders: Headers | undefined

    try {
      try {
        if (this.interceptors.request.active) {
          const intercepted = (
            this.interceptors.request as unknown as InternalInterceptorManager<
              RequestConfig
            >
          ).runMaybeAsync(context.config, 0, context.config)

          context.config = isPromiseLike(intercepted)
            ? await intercepted
            : intercepted
        }

        let headers = validateRequestConfig(
          context.config,
          headersRequired
        )

        if (this.hooks.requestHooks.active) {
          const hooks = runHooks(this.hooks.requestHooks.values(), context)

          if (isPromiseLike(hooks)) {
            await hooks
          }

          headers = validateRequestConfig(
            context.config,
            headersRequired
          )
        }

        validatedHeaders = headers
      } catch (error) {
        return await this.fail(context, error)
      }

      if (context.response) {
        try {
          const response = this.processResponse(context)
          return isPromiseLike(response)
            ? await response
            : response
        } catch (error) {
          return await this.fail(context, error)
        }
      }

      let attempt = 0

      while (true) {
        try {
          let headers = validatedHeaders

          validatedHeaders = undefined

          throwIfAborted(context.config)

          if (this.hooks.transportHooks.active) {
            const hooks = runHooks(this.hooks.transportHooks.values(), context, true)

            if (isPromiseLike(hooks)) {
              await hooks
            }

            if (!context.response) {
              headers = validateRequestConfig(context.config, headersRequired)
              throwIfAborted(context.config)
            }
          }

          if (!context.response) {
            context.response =
              headers && this.adapter.requestValidated
                ? await this.adapter.requestValidated<T>(
                    context.config,
                    headers,
                    context.preserveRaw
                  )
                : await this.adapter.request<T>(
                    context.config
                  )
          }

          const response = this.processResponse(context)
          return isPromiseLike(response)
            ? await response
            : response
        } catch (error) {
          const errorHooks = this.notifyError(
            context,
            error
          )
          const errorHooksSucceeded = isPromiseLike(errorHooks)
            ? await errorHooks
            : errorHooks

          if (!errorHooksSucceeded) {
            return await this.fail(context, context.error, false)
          }

          let decision

          try {
            if (this.hooks.retryHooks.active) {
              const resolved = this.hooks.resolveRetry(context, attempt)

              decision = isPromiseLike(resolved)
                ? await resolved
                : resolved
            }
          } catch (retryError) {
            return await this.fail(context, retryError)
          }

          if (!decision?.retry) {
            if (context.fallbackResponse) {
              return await this.recoverFromError(context)
            }

            return await this.fail(context, context.error, false)
          }

          context.error = undefined
          context.response = undefined
          context.fallbackResponse = undefined
          attempt += 1
          context.attempt = attempt

          try {
            const wait = waitForRetry(
              decision.delay ?? 0,
              context.config
            )

            if (wait) {
              await wait
            }
          } catch (waitError) {
            return await this.fail(context, waitError)
          }
        }
      }
    } catch (error) {
      // Settled hooks must see even a replacement thrown by an error interceptor.
      context.error = error
      throw error
    } finally {
      context.endTime = Date.now()

      if (this.hooks.settledHooks.active) {
        try {
          const hooks = this.hooks.runSettled(context)

          if (isPromiseLike(hooks)) {
            await hooks
          }
        } catch {
          // Final observers must not replace the request result.
        }
      }
    }
  }

  private processResponse<T>(
    context: RequestContext<T>
  ): NporaResponse<T> | Promise<NporaResponse<T>> {
    if (this.hooks.responseHooks.active) {
      const hooks = runHooks(this.hooks.responseHooks.values(), context)

      if (isPromiseLike(hooks)) {
        return Promise.resolve(hooks).then(() => {
          return this.processValidatedResponse(context)
        })
      }
    }

    return this.processValidatedResponse(context)
  }

  private async recoverFromError<T>(
    context: RequestContext<T>
  ): Promise<NporaResponse<T>> {
    context.response = context.fallbackResponse
    context.error = undefined

    try {
      const response = this.processResponse(context)

      return isPromiseLike(response)
        ? await response
        : response
    } catch (error) {
      return await this.fail(context, error)
    } finally {
      context.fallbackResponse = undefined
    }
  }

  private processValidatedResponse<T>(
    context: RequestContext<T>
  ): NporaResponse<T> | Promise<NporaResponse<T>> {
    throwIfAborted(context.config)
    if (context.config.schema && context.response) {
      return this.validateResponseSchema(context).then(() => {
        return this.processResponseInterceptors(context)
      })
    }

    return this.processResponseInterceptors(context)
  }

  private processResponseInterceptors<T>(
    context: RequestContext<T>
  ): NporaResponse<T> | Promise<NporaResponse<T>> {
    if (this.interceptors.response.active) {
      const intercepted = (
        this.interceptors.response as unknown as InternalInterceptorManager<
          NporaResponse
        >
      ).runMaybeAsync(context.response as NporaResponse, 0, context.config)

      if (isPromiseLike(intercepted)) {
        return Promise.resolve(intercepted).then(response => {
          context.response = response as NporaResponse<T>
          return context.response
        })
      }

      context.response = intercepted as NporaResponse<T>
      return context.response
    }

    return context.response as NporaResponse<T>
  }

  private async validateResponseSchema<T>(
    context: RequestContext<T>
  ): Promise<void> {
    const schema = context.config.schema
    const response = context.response

    if (!schema || !response) {
      return
    }

    const value = await validateStandardSchemaValue(
      schema,
      response.data,
      response,
      {
        failed: 'Response schema validator failed',
        invalid: 'Response schema validator returned an invalid result',
        rejected: 'Response schema validation failed'
      }
    )

    context.response = {
      ...response,
      data: value as T
    }
  }

  private notifyError<T>(
    context: RequestContext<T>,
    error: unknown
  ): boolean | Promise<boolean> {
    context.error = error

    if (this.hooks.errorHooks.active) {
      try {
        const hooks = runHooks(this.hooks.errorHooks.values(), context)

        if (isPromiseLike(hooks)) {
          return Promise.resolve(hooks).then(
            () => true,
            hookError => {
              context.error = hookError
              return false
            }
          )
        }

        return true
      } catch (hookError) {
        context.error = hookError
        return false
      }
    }

    return true
  }

  private fail<T>(
    context: RequestContext<T>,
    error: unknown,
    notifyHooks = true
  ): never | Promise<never> {
    if (notifyHooks) {
      const hooks = this.notifyError(context, error)

      if (isPromiseLike(hooks)) {
        return Promise.resolve(hooks).then(() => {
          return this.completeFailure(context)
        })
      }
    } else {
      context.error = error
    }

    return this.completeFailure(context)
  }

  private completeFailure<T>(
    context: RequestContext<T>
  ): never | Promise<never> {
    if (this.interceptors.error.active) {
      const intercepted = (
        this.interceptors.error as unknown as InternalInterceptorManager<
          unknown
        >
      ).runMaybeAsync(context.error)

      if (isPromiseLike(intercepted)) {
        return Promise.resolve(intercepted).then(error => {
          context.error = error
          throw context.error
        })
      }

      context.error = intercepted
      throw context.error
    }

    throw context.error
  }
}

interface InternalInterceptorManager<T> {
  runMaybeAsync(value: T, startIndex?: number, config?: RequestConfig): T | Promise<T>
}
