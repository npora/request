import { createClient, type Client } from './client'
import { isRequestError, RequestError } from './errors/RequestError'
import type {
  ClientOptions, HttpMethod, NporaResponse, QueryParams, RequestConfig, StandardSchemaV1
} from './types'

type Method = Exclude<Lowercase<HttpMethod>, 'query'>
type Field<T, K extends PropertyKey> = K extends keyof T ? NonNullable<T[K]> : never
type Routes<Paths, M extends Method> = {
  [P in keyof Paths]-?: [Field<Paths[P], M>] extends [never] ? never : P
}[keyof Paths] & string

type Json<T> = T extends { content: infer C }
  ? C[Extract<keyof C, 'application/json' | `application/${string}+json`>]
  : undefined
type Responses<Op> = Field<Op, 'responses'>
type Status<K> = K extends number ? K : K extends `${infer N extends number}` ? N : number
type Success<K> = K extends string | number ? `${K}` extends `2${string}` ? K : never : never
type Data<Op> = [Success<keyof Responses<Op>>] extends [never]
  ? 'default' extends keyof Responses<Op> ? Json<Responses<Op>['default']> : unknown
  : Json<Responses<Op>[Success<keyof Responses<Op>>]>

/** A status-discriminated response for an OpenAPI operation. */
export type OpenAPIResponse<Op> = {
  [K in keyof Responses<Op>]-?: NporaResponse<
    Json<Responses<Op>[K]> | (K extends Success<K> ? never : undefined)
  > & { status: Status<K> }
}[keyof Responses<Op>]

type Params<Op> = Field<Op, 'parameters'>
type ParametersOption<Op> = [keyof Params<Op>] extends [never]
  ? { params?: never }
  : {} extends Params<Op> ? { params?: Params<Op> } : { params: Params<Op> }
type Body<Op> = Json<Field<Op, 'requestBody'>>
type BodyOption<Op> = Op extends { requestBody: unknown }
  ? { body: Body<Op> } : { body?: Body<Op> }

type Managed = 'method' | 'url' | 'query' | 'searchParams' | 'json' | 'body' |
  'form' | 'formData' | 'responseType' | 'validateStatus' | 'throwHttpErrors' |
  'schema' | 'itemSchema'
type Options<Op> = Omit<RequestConfig, Managed> & ParametersOption<Op> & BodyOption<Op>
type Args<Op> = {} extends Options<Op> ? [options?: Options<Op>] : [options: Options<Op>]
// Path-level parameters may be repeated in generated operations. Ignore
// optional never placeholders so they cannot erase required path parameters.
type Defined<T> = [T] extends [never] ? {} : {
  [K in keyof T as [NonNullable<T[K]>] extends [never] ? never : K]: T[K]
}
// An operation can override a path parameter by name and location.
// Retain other names from the same location, including required ones.
type Remaining<Base, Local, K extends keyof Base> = K extends keyof Local
  ? Omit<NonNullable<Base[K]>, keyof NonNullable<Local[K]>>
  : Base[K]
type MergeParams<Base, Local> = Local & {
  [K in keyof Base as keyof NonNullable<Remaining<Base, Local, K>> extends never
    ? never : K]: Remaining<Base, Local, K>
}
type Operation<Paths, P extends keyof Paths, M extends Method> =
  Omit<Field<Paths[P], M>, 'parameters'> & {
    parameters: MergeParams<Defined<Params<Paths[P]>>, Defined<Params<Field<Paths[P], M>>>>
  }

type DataMethods<Paths> = {
  [M in Method]: {
    <P extends Routes<Paths, M>, S extends StandardSchemaV1>(
      path: P, options: Options<Operation<Paths, P, M>> & { schema: S }
    ): Promise<StandardSchemaV1.InferOutput<S>>
    <P extends Routes<Paths, M>>(
      path: P, ...args: Args<Operation<Paths, P, M>>
    ): Promise<Data<Operation<Paths, P, M>>>
  }
}

export type OpenAPIClient<Paths> = DataMethods<Paths> & {
  readonly client: Client
  readonly response: {
    [M in Method]: <P extends Routes<Paths, M>>(
      path: P, ...args: Args<Operation<Paths, P, M>>
    ) => Promise<OpenAPIResponse<Operation<Paths, P, M>>>
  }
}

type RuntimeOptions = Omit<RequestConfig, Managed> & {
  params?: {
    path?: Record<string, unknown>
    query?: QueryParams
    header?: Record<string, unknown>
    cookie?: unknown
  }
  body?: unknown
  schema?: StandardSchemaV1
}

function invalid(message: string): never {
  throw new RequestError(message, { code: 'CONFIG_ERROR' })
}

function scalar(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))) return String(value)
  return invalid('Expected a scalar OpenAPI parameter')
}

function interpolate(path: string, values?: Record<string, unknown>): string {
  if (!path.startsWith('/') || /[\x00-\x1f?#\\]/.test(path)) invalid('Expected an OpenAPI path')
  const url = path.replace(/\{([^{}]+)\}/g, (_, name: string) => {
    if (!values || !Object.prototype.hasOwnProperty.call(values, name)) {
      invalid('Missing OpenAPI path parameter')
    }
    return encodeURIComponent(scalar(values[name]))
  })
  if (url.startsWith('//') || /[{}]/.test(url) ||
      /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(url)) {
    invalid('Invalid OpenAPI path segment')
  }
  return url
}

function configure(
  client: Client, path: string, method: HttpMethod, options: RuntimeOptions = {}
): RequestConfig {
  const { params, body, ...rest } = options
  if (params?.cookie !== undefined) invalid('Use Fetch credentials for cookies')
  const config: RequestConfig = {
    ...rest, method, url: interpolate(path, params?.path),
    // An omitted operation body must clear any inherited body format.
    json: body, responseType: 'json', throwHttpErrors: true
  }
  if (params?.header || rest.headers !== undefined) {
    const headers = new Headers(rest.headers)
    for (const [key, value] of Object.entries(params?.header ?? {})) {
      if (value !== undefined) headers.set(key, scalar(value))
    }
    // Preserve core’s last-value handling for ordinary duplicate header tuples.
    if (params?.header) config.headers = headers
  }
  if (params?.query) {
    // Match core's spread semantics: explicit undefined clears the default.
    const serializer = Object.prototype.hasOwnProperty.call(config, 'querySerializer')
      ? config.querySerializer
      : client.querySerializer
    if (!serializer) {
      for (const value of Object.values(params.query)) {
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item != null) scalar(item)
        }
      }
    }
    config.query = params.query
  }
  return config
}

/** Use generated paths without loading a specification or parser at runtime. */
export function createOpenAPIClient<Paths extends object>(
  options: Omit<ClientOptions, Managed> | { client: Client } = {}
): OpenAPIClient<Paths> {
  const client = 'client' in options ? options.client : createClient(options)
  const methods = (response: boolean) => {
    const send = (method: HttpMethod) => async (path: string, input?: RuntimeOptions) => {
      let config: RequestConfig
      try {
        config = configure(client, path, method, input)
      } catch (cause) {
        if (isRequestError(cause)) throw cause
        throw new RequestError('Invalid OpenAPI parameters', { code: 'CONFIG_ERROR', cause })
      }
      if (!response) return client.request(config)
      try {
        return await client.requestResponse(config)
      } catch (error) {
        // Let authentication and retry plugins see HTTP errors first.
        if (isRequestError(error) && error.code === 'HTTP_ERROR' && error.response) {
          return error.response
        }
        throw error
      }
    }
    return {
      get: send('GET'), post: send('POST'), put: send('PUT'), patch: send('PATCH'),
      delete: send('DELETE'), head: send('HEAD'), options: send('OPTIONS')
    }
  }
  return { ...methods(false), client, response: methods(true) } as unknown as OpenAPIClient<Paths>
}
