---
"@npora/request": major
---

Introduce optional lightweight JSON, OpenAPI and pagination entry points. Reuse a configured client for typed JSON operations, or pull one page at a time with cancellation and cursor cycle detection. Existing core imports and plugin configuration remain supported. See the OpenAPI and pagination guides for usage and limitations.

Bounded responses release their reader even if cancellation stalls. Lite preserves parser status. OpenAPI and pagination clear inherited bodies and apply explicit HTTP error policies. Page numbers and cursors are fetched only when requested.
