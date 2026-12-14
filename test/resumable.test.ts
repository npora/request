import { once } from 'node:events'
import { createServer } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import { downloadResumable, uploadResumable, type DownloadCheckpoint } from '../src/resumable'

afterEach(() => vi.unstubAllGlobals())

const tag = '"v1"'
const file = new Blob(['abcdefg'])
const saved = { etag: tag, total: 7, offset: 2 }
const write = () => {}

function probe(offset = '0', length = '7') {
  return new Response(null, { headers: { 'upload-offset': offset, 'upload-length': length } })
}

function ack(offset: number) {
  return new Response(null, { status: 204, headers: { 'upload-offset': String(offset) } })
}

it('resumes upload from server state after a lost ACK, then downloads from a local checkpoint', async () => {
  const offsets: number[] = []
  let existing = ''
  const server = createServer(async (req, res) => {
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Upload-Length': 7, 'Upload-Offset': existing.length }).end()
    } else if (req.method === 'PATCH') {
      const offset = Number(req.headers['upload-offset'])
      offsets.push(offset)
      if (existing.length !== offset || req.headers['content-type'] !== 'application/offset+octet-stream') {
        return res.writeHead(409).end()
      }
      for await (const data of req) existing += data
      if (existing.length === 3) return res.destroy()
      res.writeHead(204, { 'Upload-Offset': existing.length }).end()
    } else if (req.headers.range === 'bytes=2-' && req.headers['if-range'] === tag) {
      res.writeHead(206, { ETag: tag, 'Content-Range': 'bytes 2-6/7' }).end(existing.slice(2))
    } else {
      res.writeHead(200, { ETag: tag, 'Content-Length': existing.length }).end(existing)
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error()
    const url = new URL('http://127.0.0.1:' + address.port)
    const commits: number[] = []
    const options = { chunkSize: 3, onCommit: async (n: number) => { commits.push(n) } }
    await expect(uploadResumable(url, file, options)).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
    expect(offsets).toEqual([0])
    expect(await uploadResumable(url, file, options)).toBe(7)
    expect(await uploadResumable(url, file)).toBe(7)
    expect(commits).toEqual([6, 7])
    expect(offsets).toEqual([0, 3, 6])
    expect(existing).toBe('abcdefg')
    for (const checkpoint of [undefined, saved]) {
      let result = checkpoint ? 'ab' : ''
      const last = await downloadResumable(url, { checkpoint, async write(bytes, next) {
        result += new TextDecoder().decode(bytes)
        expect(next.offset).toBe(result.length)
      } })
      expect(result).toBe('abcdefg')
      expect(last).toEqual({ ...saved, offset: 7 })
    }
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

it.each([0, -1, 0.1, NaN, Infinity])('rejects chunk size %s before dispatch', async chunkSize => {
  const send = vi.fn()
  vi.stubGlobal('fetch', send)
  await expect(uploadResumable('/', file, { chunkSize })).rejects.toMatchObject({ code: 'CONFIG_ERROR' })
  expect(send).not.toHaveBeenCalled()
})

it('checks local inputs and cancellation before dispatch', async () => {
  const send = vi.fn()
  vi.stubGlobal('fetch', send)
  const config = { code: 'CONFIG_ERROR' }
  await expect(uploadResumable('/', file, null as never)).rejects.toMatchObject(config)
  await expect(downloadResumable('/', { write, signal: {} as never })).rejects.toMatchObject(config)
  await expect(uploadResumable('/', {} as Blob)).rejects.toMatchObject(config)
  await expect(uploadResumable('/', file, { onCommit: 1 as never })).rejects.toMatchObject(config)
  await expect(downloadResumable('/', { write: null as never })).rejects.toMatchObject(config)
  await expect(downloadResumable('/', { write, headers: { 'invalid key': 'a' } })).rejects.toMatchObject(config)
  for (const change of [{ offset: 7 }, { offset: -2 }, { etag: 'W/"abc"' }, { total: Infinity }]) {
    await expect(downloadResumable('/', { write, checkpoint: { ...saved, ...change } })).rejects.toMatchObject(config)
  }
  const signal = AbortSignal.abort()
  await expect(downloadResumable('/', { write, signal })).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  await expect(uploadResumable('/', file, { signal })).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  expect(send).not.toHaveBeenCalled()
})

it.each([probe('8'), probe('1.1'), probe('2', '6'), new Response(), new Response(null, { status: 204 })])(
  'rejects an incompatible server before PATCH', async response => {
    const send = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', send)
    await expect(uploadResumable('/', file)).rejects.toMatchObject({ code: 'PARSER_ERROR' })
    expect(send).toHaveBeenCalledOnce()
  }
)

it.each([ack(2), ack(0), ack(7), new Response(), new Response(null, { status: 409 })])(
  'stops on a failed or ambiguous PATCH', async response => {
    const send = vi.fn().mockResolvedValueOnce(probe()).mockResolvedValueOnce(response)
    vi.stubGlobal('fetch', send)
    const onCommit = vi.fn()
    await expect(uploadResumable('/', file, { chunkSize: 3, onCommit })).rejects.toMatchObject({
      code: response.ok ? 'PARSER_ERROR' : 'HTTP_ERROR', status: response.status
    })
    expect(onCommit).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledTimes(2)
  }
)

it('cancels while waiting for a commit handler and sends no further slices', async () => {
  const controller = new AbortController()
  const send = vi.fn().mockResolvedValueOnce(probe()).mockResolvedValueOnce(ack(3))
  vi.stubGlobal('fetch', send)
  await expect(uploadResumable('/', file, { signal: controller.signal, chunkSize: 3, onCommit() {
    controller.abort()
    return new Promise(() => {})
  } })).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  expect(send).toHaveBeenCalledTimes(2)
})

it.each([
  { status: 200 }, { status: 416 }, { etag: '"v2"' }, { etag: 'W/"v1"' }, { etag: '' },
  { 'content-range': 'bytes 1-6/7' }, { 'content-range': 'bytes 2-6/8' },
  { 'content-encoding': 'gzip' }, { 'content-length': '6' }
])('refuses to append on mismatched range metadata %j', async change => {
  const { status = 206, ...headers } = change as { status?: number } & Record<string, string>
  const cancel = vi.fn()
  const response = new Response(new ReadableStream({ cancel }), {
    status, headers: { etag: tag, 'content-range': 'bytes 2-6/7', ...headers }
  })
  vi.stubGlobal('fetch', async () => response)
  const sink = vi.fn()
  await expect(downloadResumable('/', { write: sink, checkpoint: saved })).rejects.toMatchObject({
    code: response.ok ? 'PARSER_ERROR' : 'HTTP_ERROR', status
  })
  expect(sink).not.toHaveBeenCalled()
  expect(cancel).toHaveBeenCalledOnce()
  expect(response.body?.locked).toBe(false)
})

it.each([0, 1, 3])('bounds and verifies the actual content length (%i)', async size => {
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array(size), {
    headers: { etag: tag, 'content-length': '2' }
  }))
  const sink = vi.fn()
  await expect(downloadResumable('/', { write: sink })).rejects.toMatchObject({ code: 'PARSER_ERROR' })
  if (size > 2) expect(sink).not.toHaveBeenCalled()
})

it('accepts empty transfers and refuses unsolicited partial responses', async () => {
  const send = vi.fn().mockResolvedValueOnce(probe('0', '0'))
    .mockResolvedValueOnce(new Response(null, { headers: { etag: tag, 'content-length': '0' } }))
    .mockResolvedValueOnce(new Response(null, { status: 206, headers: { etag: tag } }))
  vi.stubGlobal('fetch', send)
  expect(await uploadResumable('/', new Blob())).toBe(0)
  expect(await downloadResumable('/', { write })).toEqual({ etag: tag, offset: 0, total: 0 })
  await expect(downloadResumable('/', { write })).rejects.toMatchObject({ code: 'PARSER_ERROR' })
})

it('applies backpressure and releases a stalled source on writer failure', async () => {
  const error = new Error('disk full')
  const checkpoints: DownloadCheckpoint[] = []
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    controller.enqueue(Uint8Array.of(1))
  })
  const body = new ReadableStream({ pull, cancel: () => new Promise(() => {}) }, { highWaterMark: 0 })
  vi.stubGlobal('fetch', async () => new Response(body, { headers: { etag: tag, 'content-length': '3' } }))
  await expect(downloadResumable('/', { async write(_, next) {
    await Promise.resolve()
    expect(pull).toHaveBeenCalledTimes(next.offset)
    if (next.offset === 2) throw error
    checkpoints.push(next)
  } })).rejects.toBe(error)
  expect(checkpoints).toEqual([{ etag: tag, total: 3, offset: 1 }])
  expect(body.locked).toBe(false)
})

it.each(['read', 'write'])('releases stream on pending %s cancellation', async mode => {
  const abort = new AbortController()
  const body = new ReadableStream({
    pull(c) {
      if (mode === 'read') abort.abort()
      else c.enqueue(Uint8Array.of(1))
    },
    cancel() { return new Promise(() => {}) }
  }, { highWaterMark: 0 })
  vi.stubGlobal('fetch', async () => new Response(body, { headers: { etag: tag, 'content-length': '3' } }))
  await expect(downloadResumable('/', {
    signal: abort.signal, write() { abort.abort(); return new Promise(() => {}) }
  })).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  expect(body.locked).toBe(false)
})
