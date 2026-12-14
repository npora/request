import { RequestError } from './errors/RequestError'
import { throwIfAborted } from './utils/createAbortError'
import { isBlob } from './utils/isBinaryBody'
import { waitForSignal } from './utils/waitForSignal'

interface TransferOptions {
  signal?: AbortSignal
  headers?: HeadersInit
  credentials?: RequestCredentials
}

export interface ResumableUploadOptions extends TransferOptions {
  /** Bytes per PATCH. Defaults to 4 MiB. */
  chunkSize?: number
  /** Runs after the server acknowledges each slice. */
  onCommit?: (offset: number) => void | Promise<void>
}

export interface DownloadCheckpoint {
  readonly etag: string
  readonly offset: number
  readonly total: number
}

export interface ResumableDownloadOptions extends TransferOptions {
  checkpoint?: DownloadCheckpoint
  /** Persist the bytes and their next checkpoint before resolving. */
  write: (bytes: Uint8Array, next: DownloadCheckpoint) => void | Promise<void>
}

function invalid(message: string): never {
  throw new RequestError(message, { code: 'CONFIG_ERROR' })
}

function mismatch(response: Response): never {
  throw new RequestError('Invalid transfer response', {
    code: response.ok ? 'PARSER_ERROR' : 'HTTP_ERROR', status: response.status
  })
}

function byteCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0
}

function count(response: Response, header: string): number {
  const raw = response.headers.get(header)
  if (!raw || !/^\d+$/.test(raw) || !byteCount(Number(raw))) mismatch(response)
  return Number(raw)
}

function prepare(url: string | URL, options: TransferOptions) {
  const { signal, credentials } = options
  if (signal != null && (typeof signal.aborted !== 'boolean' ||
      typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    invalid('Invalid transfer signal')
  }
  const config = { url, signal }
  throwIfAborted(config)
  try {
    const headers = new Headers(options.headers)
    headers.delete('range')
    headers.delete('if-range')
    return { config, init: { signal, credentials, headers, redirect: 'error', cache: 'no-store' } as const }
  } catch (cause) {
    throw new RequestError('Invalid transfer headers', { code: 'CONFIG_ERROR', cause })
  }
}

async function transport<T>(start: () => Promise<T>, config: { url: string | URL, signal?: AbortSignal }): Promise<T> {
  try {
    return await start()
  } catch (cause) {
    throwIfAborted(config)
    throw new RequestError('Transfer interrupted', { code: 'NETWORK_ERROR', cause })
  }
}

/** The session URL must identify exactly one immutable source file. */
export async function uploadResumable(
  url: string | URL,
  file: Blob,
  options: ResumableUploadOptions = {}
): Promise<number> {
  if (!options || typeof options !== 'object') invalid('Invalid upload options')
  const { chunkSize = 4 * 1024 * 1024, onCommit } = options
  if (!isBlob(file) || !byteCount(chunkSize) || !chunkSize ||
      (onCommit !== undefined && typeof onCommit !== 'function')) invalid('Invalid upload options')

  const { config, init } = prepare(url, options)
  const target = String(url)
  const head = await transport(() => fetch(target, { ...init, method: 'HEAD' }), config)
  void head.body?.cancel().catch(() => {})
  throwIfAborted(config)
  if (head.status !== 200 || count(head, 'upload-length') !== file.size) mismatch(head)
  let offset = count(head, 'upload-offset')
  if (offset > file.size) mismatch(head)
  init.headers.set('content-type', 'application/offset+octet-stream')
  while (offset < file.size) {
    const end = Math.min(offset + chunkSize, file.size)
    const body = file.slice(offset, end)
    const headers = new Headers(init.headers)
    headers.set('upload-offset', String(offset))
    const ack = await transport(() => fetch(target, { ...init, method: 'PATCH', headers, body }), config)
    void ack.body?.cancel().catch(() => {})
    throwIfAborted(config)
    if (ack.status !== 204 || count(ack, 'upload-offset') !== end) mismatch(ack)
    offset = end
    if (onCommit) await waitForSignal(() => onCommit(end), config)
    throwIfAborted(config)
  }
  return offset
}

const strongTag = /^"[\x21\x23-\x7e\x80-\xff]*"$/

/** Fail closed on changed versions, ignored ranges or encoded representations. */
function metadata(response: Response, saved?: DownloadCheckpoint): DownloadCheckpoint {
  const etag = response.headers.get('etag')
  const encoding = response.headers.get('content-encoding')
  if (!response.ok || !etag || !strongTag.test(etag) ||
      (encoding && encoding.toLowerCase() !== 'identity')) mismatch(response)
  const range = response.headers.get('content-range')
  if (!saved) {
    if (response.status !== 200 || range !== null) mismatch(response)
    return { etag, offset: 0, total: count(response, 'content-length') }
  }
  const { offset, total } = saved
  if (response.status !== 206 || saved.etag !== etag ||
      range !== `bytes ${offset}-${total - 1}/${total}` ||
      (response.headers.has('content-length') && count(response, 'content-length') !== total - offset)) {
    mismatch(response)
  }
  return saved
}

export async function downloadResumable(
  url: string | URL,
  options: ResumableDownloadOptions
): Promise<DownloadCheckpoint> {
  if (typeof options?.write !== 'function') invalid('Expected a download writer')
  const { write, checkpoint } = options
  const { config, init } = prepare(url, options)
  const saved = checkpoint && { ...checkpoint }
  if (saved !== undefined) {
    if (!saved || !byteCount(saved.offset) || !byteCount(saved.total) || saved.offset >= saved.total ||
        typeof saved.etag !== 'string' || !strongTag.test(saved.etag)) invalid('Invalid checkpoint')
    init.headers.set('range', `bytes=${saved.offset}-`)
    init.headers.set('if-range', saved.etag)
  }
  const response = await transport(() => fetch(url, init), config)
  const reader = response.body?.getReader()
  try {
    throwIfAborted(config)
    const { etag, total, offset: start } = metadata(response, saved)
    let offset = start
    while (reader) {
      const { value, done } = await transport(() => waitForSignal(() => reader.read(), config), config)
      if (done) break
      offset += value.byteLength
      if (offset > total) mismatch(response)
      const next = { etag, total, offset }
      await waitForSignal(() => write(value, next), config)
    }
    throwIfAborted(config)
    if (offset !== total) mismatch(response)
    return { etag, total, offset }
  } catch (error) {
    void reader?.cancel(error).catch(() => {})
    throw error
  } finally {
    reader?.releaseLock()
  }
}
