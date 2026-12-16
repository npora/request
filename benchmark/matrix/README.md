# Candidate HTTP matrix

Run `pnpm build && pnpm benchmark:matrix` in the repository root with Node 24
and Chrome installed. CI uses Playwright Chromium. The fixture reinstalls
its locked dependencies, then installs the actual local tarball without saving
it. The pinned registry copy in the lockfile is only the installation baseline.
Do not run another build during a measurement.

Each timestamped directory in `.artifacts/matrix` contains the tarball,
build hash, installed versions, raw rounds, browser bundles and medians.
The version in a pre-release checkout can still match the last release.
Identify builds by hash, not just version.

Node rotates twelve clients over twelve rounds (100 warmups then 800 timed
operations per client and method at concurrency 32). Chrome rotates nine
clients over nine rounds (30 warmups then 180 GETs at concurrency six).
Responses and actual server counts are checked. Undici uses request(), not
Fetch. The browser size case is a minified single GET, not a full client.
Compare at least three idle-machine runs before investigating sustained
throughput changes above 5%. Loopback results do not predict WAN latency.

## Published package

Use Node 24, the matching release source and a fresh build. Run
`node benchmark/matrix/run.mjs --registry` three times in sequence.
The runner compares the installed registry dist tree with the local build.
Run `node benchmark/matrix/snapshot.mjs DIR1 DIR2 DIR3 > snapshot.json`
with the three reported directories. Keep raw results for review. The Git
status describes the measurement workspace. The tarball hash identifies
the published package even if the benchmark harness has uncommitted edits.
