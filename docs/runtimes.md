# Runtime support

The core requires Fetch-compatible APIs. Package export conditions select files;
they do not supply Fetch, Headers, AbortController, Response, or ReadableStream.
The existing ESM/CommonJS entries work across the tested environments without
separate browser/worker/node implementations.

The default adapter reports a missing or non-callable global Fetch as
`CONFIG_ERROR`, not retryable `NETWORK_ERROR`. Provide a Fetch-compatible
`fetch` function or use a custom adapter; custom adapters do not require global
Fetch. Caller cancellation retains precedence for already-aborted requests.

| Environment | Executable verification | Scope |
| --- | --- | --- |
| Node.js 22/24/26 | Runtime CI and installed-package consumers | ESM/CommonJS and HTTP contracts |
| Deno 2.9.9 and Bun 1.4.5 | `test/edge/portable.mjs` smoke test | Built ESM, injected Fetch, query serialization, JSON and pre-aborted signals only |
| Chromium, Firefox, WebKit | Playwright | Browser APIs, cookies, serialization, cancellation and streaming |
| Dedicated Web Worker | Browser suite | Worker imports and request behavior |
| Service Worker | `browser/tests/service-worker.spec.ts` in all three engines | JSON/schema, multipart, abort, timeout, SSE states, NDJSON, tiered memory cache, form-error helper |
| Cloudflare-compatible workerd | `test/edge/run.mjs`, Miniflare 4.20260730.0, compatibility date 2026-07-30 | Same runtime contracts through a service binding, without Node compatibility flags |
| Injected Undici | `test/edge/undici.test.mjs` | Real loopback HTTP, pooled connection reuse, timeout, abort and stream cleanup |
| Vercel Edge, React Native, WeChat Mini Program, Uniapp, Taro | Not verified | Do not infer support from conditional exports or adapter injection |

The workerd suite is local runtime verification, not a deployment to Cloudflare.
Service bindings and localhost do not establish external TLS/proxy behavior,
production limits, or correctness of every plugin combination. Service Worker
support does not imply arbitrary requests survive worker termination.

## Optional cache coordination

`TieredCacheStore` does not read `navigator` or require Web Locks when
`coordination` is omitted. The cache plugin's in-flight sharing remains scoped to
its own installed instance. To enable cross-context refresh coordination, supply
an available lock manager explicitly:

```ts
const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
const store = new TieredCacheStore({
  primary,
  secondary,
  ...(typeof locks?.request === 'function' ? { coordination: { locks } } : {})
})
```

Explicit malformed coordination is a `CONFIG_ERROR`; it does not silently lose
the requested cross-context guarantee. Broadcast channels must implement
`addEventListener`, `removeEventListener`, and `postMessage`. The caller owns the
channel; dispose stores when finished.

An instance-local Map cannot coordinate separate Edge isolates. Use shared
storage/distributed coordination when the application needs that guarantee.
Web Locks may be available in Worker environments: test capabilities rather
than classifying all workers as unsupported.

## Reproduce

Use Node.js 24 and OpenSSL for the local suites. From the repository root,
install the locked development dependencies and the browsers first. Run
the suites sequentially because browser startup rebuilds `dist`.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium firefox webkit
```

```sh
pnpm build
npm ci --prefix test/edge --ignore-scripts
npm audit --prefix test/edge --audit-level high
pnpm test:edge
pnpm test:browser
```

The isolated fixture pins Undici 7.30.2 and overrides sharp to 0.35.5 to address
advisories in Miniflare's pinned dependencies. A separate `undici-next` alias pins
Undici 8.13.0 and runs the same real-HTTP dispatcher contracts on both versions;
it does not replace Miniflare's 7.x transport. Undici 8 requires Node.js 22.19.0
or newer. The fixture is audited and tested
in CI; none of its dependencies enter the published package.

## Local HTTPS contracts

`test/edge/https.test.mjs` verifies both injected Undici versions with real TLS
sockets, trusted ephemeral certificates, certificate rejection, CONNECT proxy
tunnels, slow uploads, compressed downloads, decoded limits, cancellation,
timeouts and interrupted bodies. Certificates are generated in a temporary
directory using OpenSSL and removed after the suite; no private keys are stored
in the repository. These local tests do not reproduce public Internet latency,
enterprise proxy authentication or production certificate rotation.
