# Architecture

Npora Request is a Fetch-first request layer. It keeps network I/O in adapters,
request orchestration in the core pipeline, and optional behavior in plugins.

## Request flow

```text
Client defaults + request config
              │
              ▼
       configuration merge
              │
              ▼
      request interceptors
              │
              ▼
         request hooks
              │
              ▼
            adapter
              │
              ▼
        response hooks
              │
              ▼
      response schema
              │
              ▼
     response interceptors
```

Failures enter the plugin error hooks and user error interceptors. Retry hooks
may restart the adapter stage with the same request context.

In 2.1, asynchronous error mapping and fallback processing finish before
`onSettled`. If a UI shows the wrong error, compare the adapter failure with
the final intercepted result before changing the retry policy. See the
[2.x migration checklist](migration.md) and [error reference](errors.md).

## Responsibilities

### Client

`createClient()` and `Client` expose the public request API. A client owns its
defaults, adapter, interceptors, and installed plugins. `extend()` creates a new
client with merged defaults and the selected adapter; lifecycle registrations
are intentionally not copied.

### Core

The core merges configuration, validates it, owns request context, validates
successful parsed responses when a Standard Schema is configured, and
coordinates the pipeline. Business features do not belong in this layer.

### Adapters

Adapters perform network I/O and return `NporaResponse`. `FetchAdapter` is the
default for browsers, workers, and supported Node.js releases. `MockAdapter`
supports deterministic tests. Custom adapters implement `request(config)`;
built-in fast paths are internal and optional.

### Interceptors

Request, response, and error interceptors are application-level extension
points. Priority is resolved when registrations change, so requests use cached
execution order.

### Plugins

Plugins add retry, caching, concurrency limiting, circuit breaking,
authentication, logging, and transfer progress through scoped interceptors
and hooks. A plugin may declare dependencies and conflicts, return cleanup
logic, and be removed with `unuse()`.

Both the root entry and `/core` require explicit plugin installation; choosing
an entrypoint does not automatically enable retry, caching, or circuit breaking.
The pipeline uses named lifecycle stages rather than generic nested middleware.
Built-in circuit breaking counts final settled failures after retry decisions,
so a recovered attempt does not open a circuit in either installation order.

Alternative network transports register an `onTransport` hook. It runs inside
each attempt after request coordination and before the default adapter, so XHR
progress transfers retain the same error, authentication-refresh, retry,
response, and settled lifecycle as Fetch requests.

The final `onSettled` hook runs after response/error interceptors and all retry
decisions. It is intended for terminal coordination such as releasing
deduplicated cache followers. Settled observers are isolated: one observer
cannot replace the request result or prevent later settled observers.

Plugin request configuration belongs under `RequestConfig.extensions`.
Third-party packages extend `RequestExtensions` instead of adding fields to the
core configuration type.

The full cache plugin keeps its public entry in `cachePlugin.ts`. Internal
modules separate public type declarations (`cacheTypes.ts`), statistics and
isolated observers (`cacheEvents.ts`), shared state (`cacheState.ts`), explicit
mutations (`cacheMutations.ts`), serialized operations (`cacheOperations.ts`),
and response persistence/revalidation (`cacheResponseHandler.ts`). These
modules share one state object per plugin instance. Request policy and reads
live in `cacheRequestHandler.ts`, fresh/stale entry selection in
`cacheRecordHandler.ts`, and shared misses and refresh leases in
`cacheMissHandler.ts`. `cacheInstallation.ts` owns per-installation leaders,
refresh leases, terminal settlement, and removal cleanup. Cache functions use
the standard source complexity limits without exceptions. Internal modules
are not additional package entrypoints.

`indexedDBCacheStore.ts` owns the persistent store and its transaction scopes.
Internal IndexedDB modules separate types, database/request/cursor primitives,
record validation and size accounting, option validation, and schema pruning.
Cursor callbacks remain synchronous and cleanup events follow transaction
completion. All production files and functions now use the standard complexity
limits without legacy exemptions; public store exports remain unchanged.

## Dependency direction

```text
client ──▶ core ──▶ adapters/utilities
   │          │
   └────▶ interceptors

plugins ──▶ public lifecycle contracts
```

The core never imports official plugins. Internal utilities are not exported
from the package root.

## Design constraints

- Fetch is the default transport.
- Public APIs are TypeScript-first and follow SemVer.
- The package has zero runtime dependencies.
- Optional behavior is implemented as an extension whenever practical.
- All request configuration is validated before network I/O.
- Resource cleanup is required for timeout, abort, streams, XHR, hooks, and
  plugin registrations.
- ESM and CommonJS consumers use the same public contract.
- Runtime and type exports are checked against exact allowlists.

## Source layout

```text
src/
├── adapters/       network and mock transports
├── client/         public client implementation
├── core/           merge and request pipeline
├── errors/         stable public errors
├── interceptors/   user and plugin lifecycle managers
├── plugins/        official extensions
├── types/          public TypeScript contracts
├── utils/          internal request construction helpers
└── index.ts        package-root exports
```

New top-level modules require a clear responsibility that cannot fit an
existing layer. New product behavior should normally begin as a plugin.

## Streaming reader ownership

FetchAdapter resolves the response type before wrapping its body. For streaming
responses, one reader wrapper owns byte limits, cancellation, and per-attempt
timeout cleanup. Parsing receives an already-bounded body and does not install
another size wrapper. SSE and NDJSON remain incremental consumers of that body.
Direct internal parser calls still enforce their configured limit. Buffered
responses retain their existing pre-clone and parsing limits. Total-timeout
wrappers and other plugins may add their own lifecycle boundaries.
