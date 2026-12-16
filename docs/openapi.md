# OpenAPI JSON client

Import the generated `paths` **type** from your API project. For example,
generate it with `openapi-typescript ./openapi.yaml -o ./api-types.d.ts`.
Regenerate it when the API changes. No specification, generator or schema
parser ships in your application through this entry point.

```ts
import { createOpenAPIClient } from '@npora/request/openapi'
import type { paths } from './api-types'

const api = createOpenAPIClient<paths>({ baseURL: '/api' })
const params = { path: { id: 1001 } }
const user = await api.get('/users/{id}', { params })
const created = await api.post('/users', { body: { name: user.name } })
```

This example assumes a numeric user ID and a JSON user with a name.
TypeScript checks the route, method, required parameters and JSON request
body. The methods are `get`, `post`, `put`, `patch`, `delete`, `head` and
`options`. Each method accepts routes that declare that operation.

## Keep existing plugins

Pass `{ client: existingClient }` instead of creation options to reuse the
same interceptors, adapter and plugin instances. The underlying instance
is available as `api.client`. The wrapper replaces inherited request bodies
and status policies with the operation body and normal HTTP success rules.
An operation parameter overrides the same name at the same path location.
For example, a Vue and React application can
share generated types while creating separate [session clients](./workflows.md).

## Options and serialization

| Field | Behavior |
| --- | --- |
| `params.path` | Supply unencoded scalar values. The client percent-encodes each substitution. Missing values and dot segments reject before dispatch. |
| `params.query` | Uses core query encoding, including repeated keys for arrays. For nested values or custom styles, set `querySerializer` on the client or the call. A per-call serializer overrides the default. Explicit `undefined` restores standard encoding for that call. |
| `params.header` | Scalar values override same-named per-call headers. |
| `body` | Passed to core as `json`, including arrays, scalars and null. For vendor media types supply the corresponding `Content-Type` header. |
| `schema` | Optional Standard Schema v1 validation on data methods. The schema output determines the return type. |
| `signal`, `timeout`, `totalTimeout`, `extensions` | Passed through to core. Plugins must already be installed. |

Invalid headers and malformed path parameters reject with `CONFIG_ERROR`
before dispatch. Native encoding and header errors are available as `cause`.
Use Fetch credentials for browser cookies. Explicit `params.cookie` is
unsupported. For multipart, text, binary, streaming, custom status
policies or custom OpenAPI parameter styles outside these conventions,
use the [core client](./api.md) directly.

## Inspect HTTP statuses

Data methods return the declared successful JSON payload and reject
HTTP failures. Use `api.response` to inspect a final HTTP response after
retry and authentication hooks. For an operation declaring 200 and 404:

```ts
const response = await api.response.get('/users/{id}', { params })
if (response.status === 404) {
  console.log(response.data?.message)
} else if (response.status === 200) {
  console.log(response.data.name)
}
```

Numeric status keys and numeric strings support narrowing. Range and
default entries use a broad numeric status. HTTP error data can be
undefined, including when it exceeds the error parsing limit. Transport,
cancellation and parsing failures still reject. Bodyless responses return
undefined data. The generated types describe the API contract and cannot
guarantee the actual server response. Use runtime validation for untrusted
payloads and handle unexpected statuses.

Operation parameters override path-level parameters of the same name and
location. An omitted body clears inherited request bodies. The JSON client
uses the standard HTTP success policy even when the underlying client has
custom status defaults.

## Reuse an existing client during migration

```ts
import { createClient } from '@npora/request/core'
import { createOpenAPIClient } from '@npora/request/openapi'
import type { paths } from './api-types'

const core = createClient({ baseURL: '/api', timeout: 5000 })
const typed = createOpenAPIClient<paths>({ client: core })
const controller = new AbortController()
const user = await typed.get('/users/{id}', {
  params: { path: { id: 1001 } },
  signal: controller.signal
})
```

Migrate one read operation at a time. Verify the generated route, encoded URL
and returned data against your existing client. To handle an expected 404
explicitly, use `typed.response.get`. Reserve `schema` for data methods.
A query string or fragment embedded in the route is invalid. Put filters
in `params.query` and pass path values as strings, finite numbers or booleans.
