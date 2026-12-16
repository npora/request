# Package Size

Package size is a release constraint, separate from runtime performance.
The check covers the transitive file closures loaded by the root and selected
subpath entrypoints, their gzip sizes, declaration files, and the npm tarball.

Declaration closures follow TypeScript extension substitution: `.js`, `.mjs`
and `.cjs` references resolve to `.d.ts`, `.d.mts` and `.d.cts` before checking
for matching runtime files. Runtime closures continue to follow JavaScript,
including relative dynamic imports. Shared chunks and cycles are counted once;
missing internal dependencies fail the check instead of disappearing from it.

The tsdown 0.23.2 → 0.23.7 maintenance update leaves the ESM declaration closure
at 69,043 raw / 21,214 gzip bytes. With the same source and 19 declaration files,
the CommonJS declaration layout changes from 69,089 / 21,219 to
71,445 / 21,505 bytes: +2,356 raw and +286 gzip. The old checker incorrectly
followed colliding runtime filenames and reported 167,214 raw bytes. Only the
CommonJS declaration ceilings change, from 69,100 / 21,250 to 71,600 / 21,600;
all JavaScript, consumer-bundle, tarball and other declaration budgets stay
unchanged. Public API and installed-consumer checks still apply. This is a
measured tooling layout cost, not a runtime feature or a reason to publish alone.

Build and verify the current checkout from the repository root. The
[package budget](../test/package/size-budget.json) defines the enforced
limits. Finish any browser test run first because it rebuilds `dist`.

```sh
pnpm build
pnpm test:size
```

Measure what a browser application actually receives after bundling and tree
shaking the published entrypoints:

```sh
pnpm benchmark:consumer-size -- --output .artifacts/package-size/consumer.json
pnpm benchmark:consumer-size:check .artifacts/package-size/consumer.json
```

The measurement uses esbuild with a minified ESM browser build targeting
ES2020. Its fifteen application entries cover root and core imports, Lite,
retry and cache combinations, schema errors and six optional utilities. It reports the final JavaScript
bytes, gzip bytes, and input module count. Run `pnpm build` first so the
measurement uses current `dist` output. These application bundle sizes differ
from the transitive package closure budgets below: a bundler can remove unused
exports and combine shared chunks. The consumer report is checked against
`benchmark/consumer-size-budget.json` in CI and recorded alongside the package
size report.

## Optional utilities and scheduling

The local candidate based on 2.0.0 (`4b1afb3`, 2026-12-14) adds six separate
entry points. The consumer benchmark bundles each independently, with no
framework runtime included. The Vue and React bindings accept the application's
hooks. Their standalone sizes include the scope implementation, so adding these
numbers together would double-count shared code.

The npm package ships ESM, CommonJS and declarations for all six entries.
The previous 149,500 / 524,000 byte packed and unpacked limits could not
accommodate those artifacts. The first complete build measured 157,452 /
545,805 bytes. The revised limits are 158,000 / 547,000 bytes. Priority queues
also share scheduling code between limiters, increasing the rate-limit closure
to about 3,550 gzip bytes. The additional shared chunks and type references
increase separately compressed closure sizes, including the root declarations.
The per-file limits in `test/package/size-budget.json` account for these costs.
The raw core, retry and cache ceilings were tightened.

The browser limits are independently enforced for both single and split
bundles. No existing browser budget increased. Lite now has a 2,048 byte gzip
ceiling, including invalid option normalization. The six new limits apply
individually to the exported utilities, including both transfer directions
in the resumable fixture.

## Composed lifecycle contracts

Against 1.22.4, the same consumer entries measure the following gzip cost for
cache mutation ordering, conditional-auth replay and the explicit status policy:

| Consumer | 1.22.4 bytes | Candidate bytes |
| --- | ---: | ---: |
| Root: basic | 14,795 | 14,803 |
| Core: basic | 14,786 | 14,804 |
| Core + retry | 16,178 | 16,184 |
| Core + cache | 21,366 | 21,917 |
| Core + memory cache | 16,005 | 16,014 |
| Root + retry + cache | 22,726 | 23,266 |
| Core + retry + cache | 22,781 | 23,274 |

Only the three full-cache consumer ceilings increase, by 600 bytes each. Basic,
retry, memory-cache and schema-error ceilings are unchanged. Sharing the pure
URL joiner changes chunk boundaries: core's transitive gzip closure measures
17,983 bytes even though the basic application grows only 18 gzip bytes.
Its closure ceiling increases by 350 bytes. Root ESM/CJS closures measure
52,444 / 53,528 bytes; their ceilings increase by 1,400 bytes. Tracing measures
4,584 raw / 2,286 gzip bytes (ceilings +150 / +250), and metrics measures 3,039
gzip bytes (ceiling +300). The tarball measures 141,129 bytes, with its ceiling
increased by 3,000 to 141,550. Declaration and unpacked-package ceilings remain
unchanged. No runtime dependency is added; `cachePlugin.statusCodes` is a new
optional public setting. These are explicit reliability costs, not speed claims.

## Authentication and cache identity

Compared with 1.22.3, credential-identity guards add 80 gzip bytes to the
core + cache consumer (21,286 to 21,366), 75 to root + retry + cache
(22,651 to 22,726), and 77 to core + retry + cache (22,704 to 22,781).
Those three consumer ceilings increase by 100 bytes; basic core, retry,
memory-cache and schema-error consumers are unchanged.

The root transitive closure, including auth, measures 51,133 ESM / 52,174 CJS
gzip bytes, up from 50,898 / 51,942. Their ceilings increase by 250 bytes.
The tarball measures 138,437 bytes; its ceiling increases by 600 bytes to
138,550. Declaration, core and other plugin ceilings remain unchanged.
No public API or runtime dependency is added.

## Stream iterator cancellation

Compared with released 1.22.2 (`c79219b`), interrupting pending iterator reads,
validation and SSE reconnects, with shared terminal cleanup for custom iterators,
adds the following cost to the same consumer entries:

| Application | Before gzip bytes | After gzip bytes |
| --- | ---: | ---: |
| Root: basic | 14,470 | 14,795 |
| Core: basic | 14,464 | 14,786 |
| Core + retry | 15,848 | 16,178 |
| Core + full cache | 20,970 | 21,286 |
| Core + memory cache | 15,682 | 16,005 |
| Root + retry + cache | 22,327 | 22,651 |
| Core + retry + cache | 22,376 | 22,704 |

The existing consumer measurement command reproduces these browser bundles.
The seven affected consumer ceilings increase by 375 gzip bytes each for this
reliability fix. The schema-error helper remains 268 bytes with the same ceiling;
all transitive entrypoint and declaration ceilings stay unchanged. The tarball
ceiling increases by 200 bytes, from 137,750 to 137,950 (measured: 137,868). No public
API or dependency is added. This is a resource-lifecycle fix, not a size reduction.

## Configuration merger reduction

The [configuration merger snapshot](measurements/config-merger/README.md)
records a small reduction from released 1.21.3: core basic changes from 14,524
to 14,458 gzip bytes (-66, about 0.45%). Internal helpers become module-local
functions; public APIs and configuration semantics stay unchanged. All seven
affected consumer scenarios shrink, and their budgets are tightened. The
standalone schema-error helper remains unchanged. No dynamic chunks are added.

## Reliability patch measurement

The [Fetch capability patch snapshot](measurements/fetch-capability/README.md)
compares the released 1.21.0 baseline with the environment-error correction
and internal type extraction. Core basic gzip changes from 14,510 to 14,524
bytes (+14); all consumer, executable, declaration and package ceilings remain
unchanged. The standalone form helper remains 268 bytes. This is a reliability
patch with a small net cost, not a claimed application-size reduction.

## 1.21.0 feature baseline

The [runtime hardening snapshot](measurements/runtime-hardening/README.md)
records the pre-release measurement based on 1.20.2 for the features shipped
in 1.21.0, including SSE state
notifications and the separate form-error helper. Core basic gzip grows from
14,287 to 14,510 bytes (+223); the standalone helper is 268 gzip bytes and is
absent from the basic client bundle. This is an explicit feature cost, not a
bundle-size reduction. Consumer ceilings increase by 200 bytes per existing
scenario, and the helper has its own 400-byte ceiling. Declaration ceilings
increase by 600 raw/350 gzip bytes for the new public types and option.
Executable-subpath, tarball and unpacked-package ceilings remain unchanged.

## Released measurement: 1.20.1

The [1.20.1 snapshot](measurements/1.20.1/README.md) was measured from clean
commit `6494ac4` after rebuilding, with Node.js 24.18.0, esbuild 0.28.2,
and gzip level 9. These are browser application bundles after tree shaking:

| Application | Gzip bytes |
| --- | ---: |
| Root: basic | 14,286 |
| Core: basic | 14,287 |
| Core + retry | 15,646 |
| Core + full cache | 20,792 |
| Core + memory cache | 15,507 |
| Root + retry + cache | 22,137 |
| Core + retry + cache | 22,203 |

All seven single-bundle and complete split-output measurements pass the
existing consumer budgets. Memory caching saves 5,285 gzip bytes compared with
full caching in this fixture. It omits revalidation, stale serving, concurrent
miss sharing, persistent stores, and tag invalidation. Its consumer budget
requires at least a 15% reduction from full cache.

The root and core basic imports have effectively equal bundled size in this
fixture. Subpath imports alone do not guarantee a smaller application; measure
the actual features used by the application.

## Historical implementation measurements

The measurements below describe individual earlier builds and implementation
changes. Use the versioned snapshot above for 1.20.1 bundle sizes.

Splitting the full cache implementation into internal state, mutation,
operation, observer, request coordination, response, and installation modules
reduces `cachePlugin.ts` from 1,476 to 76 lines. Cache files and functions now
use the standard complexity limits without exceptions. Explicit state sharing
and factory boundaries add a measured 746 bytes gzip to the core-plus-cache
consumer (18,666 to 19,412 bytes on the same build); the request-coordination
step contributes 304 bytes of that increment. Basic, retry-only, and
memory-cache consumer sizes are unchanged, and all consumer budgets remain
fixed. Root ESM/CommonJS, full-cache transitive, and unpacked-package budgets
track the measured implementation cost with narrow headroom. Declaration,
other subpath, and tarball budgets remain fixed. Public cache contracts and
runtime dependencies are unchanged.

The IndexedDB helper extraction also removes the last source complexity
exemption: its store file falls from 1,235 to 620 lines. All seven measured
consumer bundles are unchanged on the same build. Existing runtime,
declaration, tarball, unpacked-package, and consumer budgets remain fixed.

Generate a machine-readable report:

```sh
pnpm test:size -- --output .artifacts/package-size/report.json
```

## Budgets

The following entries record historical budget changes. Current ceilings live
in the checked-in budget files and are verified by the commands above.

The 1.19.x early-iterator cleanup fix closes response bodies and timeout/reconnect
wrappers even when a consumer returns or throws before the first read. A shared
initializer marks generator entry once, leaving native `next()` dispatch intact.
Relative to 1.19.2 on the same build, root ESM/CommonJS closures grow by 620/676
raw bytes, and core grows by 620 bytes. Consumer gzip grows by 186–202 bytes.
Only exceeded raw, tarball, unpacked, and consumer budgets receive narrow
headroom for this lifecycle correction. Compressed package-closure, declaration,
individual-plugin, and testing budgets remain fixed.

The 1.19.x transport-hook correction revalidates final configuration before
adapter fallback on every attempt. Consumer gzip grows by 8–16 bytes on the same
build. Only the root retry/cache consumer exceeds its previous budget (21,501
bytes against 21,500), so that limit moves to 21,550 bytes. All other consumer
and package budgets remain fixed; requests without transport hooks retain the
existing validation handoff.

The 1.19.x interceptor/schema cancellation fix adds abort-aware waiting and
continuation checks. Relative to the auth-removal build, root ESM, root CommonJS,
and core closures grow by 195, 306, and 263 raw bytes respectively. The measured
consumer gzip increment is 93–115 bytes. Only exceeded raw, unpacked, and consumer
budgets receive narrow additional headroom; compressed package-closure,
declaration, tarball, memory-cache consumer, and root retry/cache consumer
budgets stay fixed.

The same change extracts the bodyless-response predicate so MockAdapter does
not load streaming parsers through its response utility import. Its testing
entry closure falls from 18,038 to 7,831 raw bytes and from 6,816 to 3,504 gzip
bytes on the same build. The testing-entry budgets are lowered accordingly.

The 1.19.x authentication refresh-removal fix adds installation participation
tracking and isolates replacement refresh operations from late completions.
On the same build, root ESM and CommonJS closures each grow by 190 raw bytes;
gzip grows by 74 and 75 bytes respectively. Only the root runtime budgets
increase, with narrow headroom for that correctness cost. Core, individual
subpaths, declarations, tarball, unpacked, and consumer budgets stay fixed.

Budgets live in `test/package/size-budget.json`. They include deliberate
headroom above the measured baseline so that tiny serializer or bundler
differences do not make builds flaky.

The check fails when any raw asset, gzip asset, npm tarball, or unpacked
package exceeds its budget. Do not raise a budget only to make CI pass:
inspect the bundle change, remove accidental code first, and document any
intentional product tradeoff.

The declaration-file budget includes additional headroom for the public retry
lifecycle types introduced in 1.2.0. Version 1.3.0 then raised runtime and
complete-package budgets for the intentional cache store, concurrent request
coordination, and settled lifecycle implementation.

Version 1.4.0 raised the runtime, declaration, and package budgets for the
method-aware MockAdapter router and its deterministic delay, failure, matching,
and history features. No runtime dependency was added.

Version 1.5.0 raised the same budgets for the official circuit-breaker state
machine, bounded half-open concurrency, final-outcome accounting, public types,
and lifecycle observers. The package continues to have zero runtime
dependencies.

Version 1.7.0 raised the ESM, CommonJS, and unpacked-package budgets for the
official concurrency plugin's origin isolation, FIFO queue, cancellation and
timeout cleanup, bounded key retention, public types, and stable overload error
code. Compressed entrypoint and tarball budgets remain unchanged.

Version 1.8.0 raised the compressed ESM and CommonJS budgets for intentional
browser response-size enforcement, bounded stream wrappers, and FormData
nesting protection. Raw entrypoint, declaration, tarball, and unpacked-package
budgets remain unchanged.

Version 1.9.0 raised the compressed entrypoint, declaration, and tarball
budgets for the first-party SSE and NDJSON incremental parsers, async iterator
cancellation, streaming error normalization, public event type, and client
convenience methods. Raw JavaScript and unpacked-package budgets remain
unchanged, and the package still has zero runtime dependencies.

Version 1.10.0 raised the raw and compressed entrypoint, declaration, tarball,
and unpacked-package budgets for the copied Standard Schema v1 protocol types,
schema-aware client overloads, response validation pipeline, and unified
validation error metadata. The feature adds no runtime dependency; the new
limits also account for the synchronized feature, support-policy, and
supply-chain README while retaining measured headroom without hiding larger
future growth.

The official rolling-window rate limiter adds a standalone plugin subpath,
strict attempt timestamp accounting, FIFO cancellation-aware queues, bounded
key retention, public request options, and a stable error code. Root,
declaration, tarball, and unpacked budgets track its measured cost plus narrow
headroom; the new rate-limit subpath has its own transitive budget, unrelated
core and plugin budgets remain fixed, and no runtime dependency was added.

Versions 1.11.0 through 1.14.0 kept the same budgets while adding native
ordered `URLSearchParams`, retry-aware progress transports, richer progress
events, and backpressure-aware streaming downloads. By 1.14.0 the raw
entrypoints and unpacked package had less than one percent headroom remaining.

Version 1.14.1 minifies the published JavaScript entrypoints after tree
shaking while preserving exported constructor names. The ESM entrypoint
decreased from about 104 kB to 62 kB, its gzip size decreased from about 22.3
kB to 16.9 kB, and the unpacked package decreased from about 292 kB to 208 kB.
Type declarations are unchanged. The JavaScript, tarball, and
unpacked-package budgets were lowered at the same time so this recovered
headroom cannot be consumed accidentally by later features.

Published JavaScript is optimized for machines rather than direct inspection.
Use the tagged repository source when debugging internals; public error names,
codes, metadata, export names, constructor names, and declarations remain
verified package contracts.

Version 1.15.0 split the root bundle into shared ESM and CommonJS chunks and
added core, individual plugin, and testing subpath exports. Size checks follow
each entry's static imports so moving code from an entry wrapper into a shared
chunk cannot make the measured runtime cost appear smaller. The installed
package grows modestly from the extra entry declarations, while applications
can avoid loading unrelated plugins and MockAdapter code.

The conditional cache revalidation change raises the cache subpath, root
runtime, tarball, and unpacked-package budgets by the measured implementation
cost plus narrow headroom. This covers validator retention, conditional request
headers, request cache directives, `304` response restoration, and metadata
merging without adding a runtime dependency; unrelated subpath and declaration
budgets remain fixed.

The bodyless download fix preserves `undefined` for ordinary HEAD/204/205/304
responses with progress reporting and returns a usable empty stream for explicit
stream output even without a progress callback. Shared stream validation and
single-use helper removal reduce the unpacked package by 248 bytes compared
with the preceding SSE cancellation fix. The npm tarball grows from 136648 to
136688 bytes because compressed output also depends on generated chunk contents
and names. Its ceiling moves from 136650 to 136750 bytes for this correctness
change; all entrypoint, gzip, declaration, consumer and unpacked ceilings stay
unchanged.

Bounded stale-if-error recovery adds a small core fallback handoff, the public
request option, cache directive parsing, retry-aware recovery, and strict error
classification. The root, core, cache, declaration, tarball, and unpacked
budgets were raised by the measured cost plus narrow headroom; unrelated plugin
and testing entry budgets remain fixed and no runtime dependency was added.

Stale-while-revalidate adds an internal plugin dispatch channel, immutable
request-input snapshots, deduplicated and abortable background refresh state,
the public request option, and directive parsing. Runtime, declarations,
tarball, and unpacked budgets track the measured implementation cost; no
runtime dependency was added.

Cache observability adds dependency-free aggregate counters and privacy-safe
lifecycle events to the cache subpath. The implementation deliberately omits
request identifiers and isolates observer failures; runtime, declaration, and
package budgets include only the measured feature cost plus narrow headroom.

Targeted cache deletion adds per-key generation isolation, asynchronous store
coordination, in-flight detachment, and background-refresh cancellation. This
keeps unrelated requests cacheable while ensuring older same-key work cannot
repopulate an invalidated entry; budgets track the measured implementation and
public type cost without adding a dependency.

Bounded cache tags add grouped invalidation to the default memory store and an
optional capability for custom stores. Per-key active tag state and per-tag
asynchronous coordination prevent stale in-flight writes without introducing
an unbounded plugin-side index; package budgets include the measured cost.

Successful-mutation invalidation retains bounded request-scoped tag metadata
through retries and performs final-outcome-aware cleanup from the settled
lifecycle. Async stores are awaited and failures remain isolated from an
otherwise successful response; the size budget tracks this orchestration.

IndexedDB cache observability adds current-schema aggregate usage inspection
and privacy-safe eviction, recovery, cleanup, and rejection summaries. The
root, cache, declaration, tarball, and unpacked budgets were raised by the
measured implementation and public type cost plus narrow headroom; no runtime
dependency was added.

IndexedDB admission policies add one synchronous-or-asynchronous decision hook,
strict callback validation, same-key rejection cleanup, and an aggregate event
reason. Runtime, declaration, tarball, and unpacked budgets track the measured
cost plus narrow headroom without affecting unrelated subpaths.

Bounded IndexedDB compaction adds cursor-based maintenance, aggregate cleanup
results, stale-window controls, batch limits, and public option/result types.
The same change makes usage inspection constant-memory. Root, cache,
declaration, tarball, and unpacked budgets track the measured cost plus narrow
headroom; core and unrelated plugin budgets remain fixed.

The final IndexedDB forward-compatibility audit makes reads, deletes, writes,
clearing, compaction, LRU accounting, and quota recovery preserve every higher
schema version even if it occupies an older key or uses an incompatible record
envelope. The root, cache, tarball, and unpacked budgets include only this
measured guard and narrow headroom; declarations and unrelated subpaths remain
fixed.

The post-1.15 retry correction adds timeout and HTTP 425 classification to the
existing retry subpath, while privacy-reduced `RequestError` JSON output adds a
small public method declaration and shared runtime helper. Root and declaration
budgets were raised only by the measured cost plus narrow headroom; retry and
all other subpath, gzip, tarball, and unpacked-package budgets remain fixed.

Explicit inherited-header removal and cross-realm native `Headers` detection
add guarded core merge and validation paths without widening `HeadersInit` or
adding dependencies. Root, core, declaration, and unpacked-package budgets
track the measured implementation cost plus narrow headroom; unrelated plugin,
testing, and tarball budgets remain fixed.

Fetch-compatible transport injection adds one validated public option and a
single built-in adapter dispatch branch. Root, core, declaration, and unpacked
budgets include the measured implementation and type cost plus narrow
headroom; plugin, testing, runtime gzip, and tarball budgets remain fixed.

Custom buffered JSON codecs add validated request callbacks, asynchronous
Fetch and XHR parsing, serializer return checks, and a cache-safety guard. Root,
core, cache, testing, declaration, tarball, and unpacked budgets track the
measured feature cost plus narrow headroom; unrelated plugin budgets remain
fixed and no runtime dependency was added.

Server-directed retry timing adds ordered parsing for `Retry-After`, standard
rate-limit reset timing, common vendor aliases, and timestamp-aware HTTP 413
gating. Root, retry, tarball, and unpacked budgets include the measured cost
plus narrow headroom; core, cache, testing, declaration, and unrelated plugin
budgets remain fixed.

Custom object-query serialization adds one validated callback, shared Fetch/XHR
URL encoding, and a cache-safety opt-in through explicit keys. Root, core,
declaration, tarball, and unpacked budgets include the measured implementation
and public type cost plus narrow headroom; cache and unrelated plugin budgets
remain fixed and no runtime dependency was added.

Explicit FormData response parsing adds native Fetch, bounded-buffer, and XHR
branches plus a cache-safety exclusion for mutable multipart values. Root,
core, testing, tarball, and unpacked budgets track the measured cost plus narrow
headroom; declarations, cache, and unrelated plugin budgets remain fixed.

Overall request deadlines add lifecycle-wide signal racing, retry-delay and
hook coverage, plus deterministic cleanup for buffered and streaming results.
Root, core, declaration, tarball, and unpacked budgets include the measured
implementation and public option cost plus narrow headroom; plugin and testing
subpath budgets remain fixed.

Portable byte responses add native `Response.bytes()` dispatch, an ArrayBuffer
fallback, bounded-read and XHR conversion branches, and a cache-safety guard.
Root, core, cache, testing, tarball, and unpacked budgets track the measured
cost plus narrow headroom; declarations and unrelated plugin budgets remain
fixed.

Context-aware JSON parsing adds one public context type and supplies existing
request and response objects to the callback across Fetch and XHR paths. Only
declaration, tarball, and unpacked budgets were raised by the measured type and
documentation cost plus narrow headroom; runtime budgets remain fixed.

Declarative retry status and timeout policies add normalized status matching
plus tri-state custom-decision fallback. Root, retry, declaration, tarball, and
unpacked budgets track the measured implementation and public type cost plus
narrow headroom; core, cache, testing, and unrelated plugin budgets remain
fixed.

Bounded HTTP-error parsing prevents stalled response bodies and asynchronous
JSON decoders from keeping requests pending forever. The shared Fetch/XHR
implementation raises only the root, core, testing, tarball, and unpacked
budgets by its measured cost plus narrow headroom; declarations, retry, cache,
and unrelated plugin budgets remain fixed, with no runtime dependency added.

Malformed HTTP-error payload fallback reuses the same shared boundary and
error-data sentinel, preserving HTTP classification without adding public API
or a runtime dependency. Existing package-size headroom covers the small
branch; no budget is raised pre-emptively.

Complete JSON root-value support corrects null-body validation and widens the
existing public shortcut type without adding a serialization branch. Only the
unpacked-package budget required measured adjustment plus narrow headroom;
runtime, declaration, subpath, gzip, and tarball budgets remain fixed.

Shallow-merged local request context adds validated metadata cloning through
core configuration and request snapshots. Root, core, declaration, tarball,
and unpacked budgets track the measured implementation, type, and documentation
cost plus narrow headroom; plugin and testing budgets remain fixed and no
runtime dependency was added.

Per-item SSE and NDJSON Standard Schema validation reuses the existing schema
contract and streaming cancellation path. Root and declaration budgets include
the measured lazy validation, inferred overloads, and error-location metadata.
Core, testing, tarball, and unpacked budgets also track their transitive share;
no runtime dependency or buffering layer is added.

The OpenTelemetry integration is a first-party structural adapter with a
separate `plugins/opentelemetry` entry point. Root, declaration, tarball, and
unpacked budgets include the measured public export and types, while the new
subpath has an independent transitive budget. No OpenTelemetry SDK or exporter
is bundled or declared as a runtime dependency.

Opaque Fetch response handling adds filtered-response classification and cache
isolation without a public type or dependency. Root, core, tarball, and
unpacked budgets plus the cache subpath track the measured implementation and
documentation cost with narrow headroom; declarations and unrelated plugin
subpath budgets remain fixed.

Response-type-driven content negotiation adds a compact media-type lookup on
the shared Fetch/XHR request builder. Root, core, tarball, and unpacked budgets
track the measured implementation and documentation cost plus narrow headroom;
declaration and plugin subpath budgets remain fixed and no dependency was
added.

Native `URL` inputs add cross-realm brand checking, early lifecycle
normalization, and public method/type declarations. Root, core, declaration,
tarball, and unpacked budgets track the measured implementation and documented
API cost plus narrow headroom; plugin and testing subpath budgets remain fixed
and no dependency was added.

Non-throwing HTTP status handling adds policy validation, inherited-policy
replacement, and shared Fetch/XHR/Mock status dispatch. Root, core, declaration,
testing, tarball, and unpacked budgets track the measured implementation and
documented API cost plus narrow headroom; retry and cache plugin budgets remain
within their existing limits and no dependency was added.

Cross-realm error guards add shared non-enumerable brands, public type guards,
and internal classification across transports and plugins. Root, core, retry,
cache, testing, declaration, tarball, and unpacked budgets track their measured
cost plus narrow headroom; no runtime dependency was added.

Query-safe `baseURL` composition adds a fast-path URL-reference split for base
queries, fragments, and suffix-only inputs. Root, core, tarball, and unpacked
budgets track the measured runtime and documentation cost plus narrow headroom;
declaration and plugin subpath budgets remain fixed and no dependency was added.

Bounded HTTP error parsing adds a 10 MiB default guard, known-length Fetch
preflight, chunked-body cancellation, XHR parse avoidance, and one public
configuration option. Root, core, declaration, tarball, and unpacked budgets
track the measured implementation and type cost plus narrow headroom; plugin
and testing subpath budgets remain fixed and no dependency was added.

Cross-realm native body support replaces `instanceof` checks with
non-consuming platform brand checks for streams, multipart values, blobs, and
array buffers. Detection code is split by body category so retry and cache
subpaths load only what they use. Root, core, retry, cache, testing, tarball,
and unpacked budgets track the measured safety cost plus narrow headroom; no
runtime dependency was added.

The 1.17 hardening patch prevents inherited nested client configuration and
adapters from becoming trusted own fields during merging, keeps body-bearing
requests out of automatic cache keys, and preserves explicit null error data.
Its second audit also rejects malformed structured request options, prevents
inherited plugin defaults from entering overrides, and normalizes trailing
query delimiters. Sanitized defaults snapshots restore the hot merge path and
skip body ownership probes for known body-free defaults. Root, core, cache,
tarball, and unpacked budgets include the measured guards and snapshot metadata
plus narrow headroom; declarations and unrelated plugin subpaths remain fixed.

`pnpm test:package` includes the size check, so release verification cannot
publish a package that exceeds the checked-in budgets. CI also stores the JSON
report for comparing changes over time.

Optional SSE reconnection adds one bounded iterator coordinator and a public
options type. Root, core, declaration, testing, tarball, and unpacked budgets
include the measured cost with narrow headroom; plugin subpath budgets and
runtime dependencies are unchanged. On the Node.js 24/esbuild consumer check,
the basic root and core entries measure 13,555 and 13,554 gzip bytes; core
plus cache measures 20,013, and the two retry-plus-cache entries measure
21,355 and 21,425. Their consumer budgets track these measured bundles with
narrow headroom. Retry-only and memory-cache budgets remain fixed.

Origin-shared 429 cooldowns add bounded Retry-After state and timer handling to
the existing rate-limit subpath. OpenTelemetry metrics use a separate
`plugins/opentelemetry-metrics` entry point and structural Meter API, so no SDK
or exporter dependency is bundled. Root, declaration, rate-limit, tarball, and
unpacked budgets track the measured public API; the metrics subpath has its own
narrow transitive budget. Full stream-consumption measurement adds isolated
ReadableStream and async-iterable wrappers to that optional subpath; updated
budgets include their measured cost without adding a runtime dependency.

## Reproducible consumer reports

Current consumer reports use schema version 3; archived schema 2 reports remain
readable by the budget checker. In addition to the existing `results`
measurements, they include package version, Node/CPU details, Git revision and
dirty state, esbuild version, gzip level, and SHA-256 hashes of the complete
`dist` tree and root lockfile. Build immediately before measuring: the hash
identifies the actual artifacts, but does not prove that an old build matches
the current source. Generated timestamps do not participate in build hashes.

Each scenario also lists input modules ranked by `bytesInOutput`, from esbuild's
metafile. These are uncompressed contributions after tree shaking. Gzip shares
a dictionary across the bundle, so compressed module costs cannot be added or
inferred from these values. Use the ranking to choose code to inspect, then
measure the complete consumer again after an optimization.

For an optional fixed-version browser comparison with Axios, Ky, ofetch, and
native Fetch, see [pinned library comparison](benchmark.md#pinned-library-comparison).

The [1.19.3 measurement snapshot](measurements/1.19.3/README.md) contains historical
consumer and fixed-version browser comparison reports. Its basic core consumer
is 13,889 gzip bytes; full cache is 20,364 and memory cache is 15,104. Existing
budgets pass unchanged. Historical measurements above describe their own builds
and should not be substituted for this versioned report.

## Initial and complete split bundles

Schema 3 adds `splitResults` for each consumer, using the same entry source,
target, and minifier as the existing single-bundle `results`. With esbuild
splitting enabled, `initial` counts the application entry and its transitive
static imports once, `lazy` counts the remaining emitted chunks, and `total`
counts all emitted files. Each contains `bytes`, `gzipBytes`, and `files`.
Gzip values sum each file compressed independently; they do not represent one
concatenated gzip stream. HTTP request overhead and load latency are excluded.

CI checks that initial and lazy costs sum to total, and applies each existing
consumer gzip ceiling to the complete split output as well as the single bundle.
This prevents moving code into async chunks from hiding growth. Graph-accounting
tests cover shared chunks, static cycles, external dependencies, missing metadata,
and oversized lazy output behind a passing initial bundle.

The [streaming parser experiment](measurements/streaming-split/README.md) saved
only 227 initial gzip bytes while adding 981 bytes to all split chunks and 251
bytes to a single bundle. The experimental patch was not adopted, and existing
budgets remain fixed.
