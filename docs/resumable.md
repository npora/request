# Resumable transfers

Import these helpers from `@npora/request/resumable` when your server implements the contract below. They use native Fetch, bypass client plugins, disable caching and reject redirects. Use absolute URLs in Node.js. Both accept `headers`, `credentials` and `signal`. To set a deadline, pass `AbortSignal.timeout(ms)` where supported. A timeout from that signal is treated as cancellation.

## Upload a Blob

```ts
import { uploadResumable } from '@npora/request/resumable'

async function send(sessionURL: string, file: Blob, signal: AbortSignal) {
  return uploadResumable(sessionURL, file, {
    signal,
    chunkSize: 4 * 1024 * 1024,
    onCommit(offset) {
      console.log('Bytes accepted by the server', offset)
    }
  })
}
```

Create a separate server session for each immutable file. Keep its URL tied to the source and current account. The library can check size only. A different file of the same size requires a new session.

1. `HEAD` on the session URL must return 200, `Upload-Length` (full size) and `Upload-Offset` (next uncommitted byte). Both headers are unsigned decimal byte counts.
2. The helper reads one Blob slice at a time, defaulting to 4 MiB. Each `PATCH` carries the current `Upload-Offset` and `Content-Type: application/offset+octet-stream`. The server must atomically reject stale offsets and advance the offset only after committing the slice.
3. Return 204 with the new `Upload-Offset`. The helper verifies the exact offset and awaits `onCommit` before sending another slice. It returns the final byte count. Processing or publishing the asset is a separate server operation.

If the connection drops, call the helper again with the original file and session URL. Every call starts with a fresh HEAD. A lost acknowledgement never triggers an automatic PATCH retry. Session creation, expiration, authorization, integrity checks and finalization are application responsibilities. This is a minimal offset protocol, not a full tus implementation.

## Stream a download

```ts
import { downloadResumable, type DownloadCheckpoint } from '@npora/request/resumable'

interface Store {
  checkpoint?: DownloadCheckpoint
  commit(position: number, bytes: Uint8Array, next: DownloadCheckpoint): Promise<void>
}

async function save(url: string, store: Store, signal: AbortSignal) {
  return downloadResumable(url, {
    signal,
    checkpoint: store.checkpoint,
    async write(bytes, next) {
      await store.commit(next.offset - bytes.byteLength, bytes, next)
    }
  })
}
```

A fresh GET requires 200, a strong quoted ETag, Content-Length and an uncompressed body. The helper reads one chunk at a time and waits for each write to finish. Persist the bytes and next checkpoint together. Key the store by account, resource and representation. On recovery, verify that the stored prefix length equals `checkpoint.offset` and truncate any uncommitted tail.

For an incomplete checkpoint, the helper sends `Range: bytes=<offset>-` and `If-Range` with the previous ETag. It accepts only 206 with the same strong ETag, a matching Content-Range through the last byte and matching Content-Length when present. An ignored range, changed version or unexpected encoding fails before any bytes are appended. Stop using the old checkpoint and explicitly start a fresh download into an empty store if the version changes. Validate the completed file before making it visible. The returned checkpoint has `offset === total` and must not be submitted as an incomplete checkpoint.

## Checkpoint boundaries

`DownloadCheckpoint` has three readonly fields. `etag` is the strong quoted
tag including its quotes, `offset` is the next byte to write, and `total`
is the full representation length in bytes. Both counts must be nonnegative
safe integers. Only pass a saved checkpoint when `offset < total`. Even a
saved zero offset starts a range request. Omit the checkpoint for a fresh GET.
The helpers discard caller-supplied `Range` and `If-Range` headers.

An upload requires a positive safe integer `chunkSize`. When HEAD already
reports the full length, the helper returns that length without issuing
PATCH or calling `onCommit`. A zero-length download can similarly complete
without a `write` callback. Record completion from the returned promise.

## Failure handling

- `CONFIG_ERROR` indicates invalid local transfer parameters.
- `HTTP_ERROR` preserves unsuccessful HTTP statuses. `PARSER_ERROR` covers protocol mismatches and short or excess bodies that reach the reader. Fetch can also report a truncated stream as `NETWORK_ERROR`.
- `ABORT_ERROR` stops further work. The reader is released even if source cancellation stalls. Make callbacks observe the same signal and wait for outstanding local writes to settle before resuming. Callback errors propagate unchanged.
- For cross-origin browser requests, allow the required methods and request headers and expose ETag, Content-Range, Content-Encoding, Upload-Length and Upload-Offset. Serve downloads without compression or intermediary transformation.
