# Upgrading to 2.x

[中文升级指南](https://request.npora.live/zh-cn/migration/v2/)

Start with one read-only endpoint on a staging server. Save the previous lockfile.
Install `@npora/request@^2` and run your type checker, then compare the URL,
headers, decoded result and error code against your existing integration.
Keep the package-root imports, `createClient`, interceptors and plugin
`extensions` configuration. Test both Node and the browser if you use SSR.

1. Verify cancellation during a slow stream and bounded HTTP error bodies.
   Check that the reader is released even if cancellation never settles.
2. If adopting [OpenAPI](./openapi.md) or [pagination](./pagination.md),
   check body and status handling. These optional entry points replace
   inherited request bodies and HTTP policies. Test query serialization,
   empty pages and repeated cursors before switching an existing list.
3. In 2.1, settled observers run after asynchronous error mapping and
   fallback processing. Verify the final displayed error and cleanup order.
   Test logout and scope cancellation while a request is in flight.
4. Roll out a read path first. Never send duplicate production writes for
   comparison. Restore the previous manifest and lockfile together to revert.

### Check the installed version

In an npm project, run these commands from the application root:

```sh
npm install @npora/request@^2
npm ls @npora/request
```

Check the resolved version before using features added in 2.1. Run your
application's type checks and integration tests, then commit the manifest
and lockfile together. For component cleanup, see [Vue and React request
lifetimes](frameworks.md). For a switch from Axios, use the [Axios
migration guide](axios-migration.md).

## Migrating from 0.x to 1.x

Version 1.0 freezes the package-root API and removes compatibility surfaces
that were deprecated during 0.x.

## Runtime requirement

Node.js 22 or newer is required. Browser builds require standards-compatible
Fetch, `Headers`, `Response`, and `AbortController` implementations.

## Namespaced plugin configuration

Move plugin-owned request options under `extensions`.

Before:

```ts
await request.get('/users', {
  retry: {
    retries: 2
  },
  cache: {
    enabled: true
  }
})
```

After:

```ts
await request.get('/users', {
  extensions: {
    retry: {
      retries: 2
    },
    cache: {
      enabled: true
    }
  }
})
```

The same rule applies to `auth`, `logger`, `upload`, and `download`.

## Cache invalidation

The global `clearCache()` export was removed. Each cache plugin owns an isolated
store, so retain the plugin instance and clear it directly.

Before:

```ts
import {
  cachePlugin,
  clearCache
} from '@npora/request'

request.use(cachePlugin())
clearCache()
```

After:

```ts
import { cachePlugin } from '@npora/request'

const cache = cachePlugin()

request.use(cache)
cache.clear()
```

## Fetch adapter on Node.js

Supported Node.js releases use their standards-compatible native Fetch
implementation through `FetchAdapter`. A separate Node-only adapter is not
required for normal HTTP requests.

Use a custom adapter only when a transport needs capabilities outside Fetch,
such as specialized proxy, dispatcher, connection, or protocol control.

## Complete responses

Data-first methods return the parsed body:

```ts
const user = await request.get<User>('/users/1')
```

Use `requestResponse()` or an HTTP `*Response()` method for response metadata:

```ts
const response = await request.getResponse<User>('/users/1')
```

## Recommended migration process

1. Upgrade the application runtime to Node.js 22 or newer.
2. Enable strict TypeScript checking.
3. Move all plugin request configuration under `extensions`.
4. Replace global cache invalidation with instance-level `clear()`.
5. Run integration tests around retries, authentication refresh, and custom
   adapters.
6. Review error handling against the stable `RequestError` codes.
