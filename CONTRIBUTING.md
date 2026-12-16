# Contributing

## Keep the working tree tidy

Coverage, browser reports and CI benchmark/size reports live under the ignored
`.artifacts/` directory. `dist/` remains the package's build output. The
[request playground](https://github.com/npora/online/tree/main/request)
builds and tests the site from a pinned library revision.

```sh
pnpm clean:dry-run
pnpm clean
```

The cleaner removes known generated outputs, legacy report directories,
project-local caches and generated package tarballs. It retains installed
dependencies, source, tests, `.git`, environment files and IDE preferences.
Archived evidence under `docs/measurements/` is maintained documentation.
Rebuild before running checks that consume `dist/`. Generate fresh test reports
when needed; they are not source files to commit.

## Setup

Requirements:

- Node.js 24 for local development.
- pnpm 11.10.0.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
node test/docs.mjs
pnpm test
```

Dependency resolution enforces peer compatibility. Keep the OpenTelemetry API
within both test SDKs' declared peer ranges; the current `~1.9.1` range avoids
API 1.10 while those SDKs require `<1.10.0`. Review these ranges together when
updating the observability test dependencies.

## Making changes

- Keep core request behavior small and stable.
- Prefer plugins for optional features.
- Add tests for every behavior change and regression.
- Preserve the zero-runtime-dependency policy.
- Do not export internal modules from the package root.
- Update the API, architecture, migration, security, or testing documentation
  when their contracts change.

User-visible changes require a Changesets entry:

```sh
pnpm changeset
```

Use an empty changeset only for changes that do not affect the published
package. A README correction that must reach npm needs a patch changeset.
See the [release workflow](.changeset/README.md).

## Before opening a pull request

```sh
pnpm typecheck
node test/docs.mjs
pnpm test:coverage
pnpm test:examples
pnpm benchmark:types
pnpm test:release-workflow
pnpm build
pnpm test:package
pnpm test:security
pnpm audit:dependencies
```

Run `pnpm test:browser` when request transport, lifecycle, progress, or browser
behavior changes.

## Security

Do not open a public pull request for an undisclosed vulnerability. Follow
[SECURITY.md](SECURITY.md) for private reporting.
