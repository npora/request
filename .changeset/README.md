# Releasing @npora/request

Run `pnpm changeset` from the repository root. Describe what changes for
consumers and include upgrade steps when needed.

- Use a patch for compatible fixes, including corrections to the README shipped on npm.
- Use a minor for new compatible public APIs and a major for breaking changes.
- Use `pnpm changeset --empty` only when the published package is unaffected.

Follow the [contribution checks](../CONTRIBUTING.md) before submitting.
After CI on main succeeds, the Release workflow opens a version pull request.
Review its package version and changelog before merging. The next successful
main build triggers publication. Verify the registry tarball and GitHub release
before updating the [website source pin](https://github.com/npora/online/blob/main/request/source.env).
