# Npora Request Inspector

Local preview for Chrome. In chrome://extensions enable developer mode and
load this directory unpacked. Open a site you control, run requests and
click the extension. Refresh to read the page's current Resource Timing
buffer. The main frame's most recent 100 Fetch/XHR entries show duration,
available HTTP status and nearest-rank P95. Cross-origin restrictions and
buffer eviction can hide results. A question mark means unavailable status.

Only the current tab is accessed after a click. No persistence or telemetry.
The extension does not inspect cookies, URLs, bodies or headers and does not
distinguish Npora calls from other libraries. Remove it in chrome://extensions.

## Browser acceptance

From the Request repository root, install the locked development dependencies
and run `pnpm exec playwright install chromium`, then:

```sh
node --test test/inspector.test.mjs
node test/inspector-browser.mjs
```

The second command uses Playwright's bundled Chromium with a disposable
profile. It enables the extension debugging protocol only in that process.
It loads this unpacked directory unchanged, opens a loopback page, performs
Fetch (200) and XHR (429), and invokes the toolbar action to grant activeTab.
The test reads the actual popup, checks timings, status and redaction, and
closes the temporary browser. It does not connect to an existing profile.
