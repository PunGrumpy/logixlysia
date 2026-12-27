import { describe, expect, mock, spyOn, test } from 'bun:test'
import { Elysia, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { laterTurns } from '../_helpers/later-turns'
import { neverSettles } from '../_helpers/never-settles'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

interface CapturedMeta {
  context?: Record<string, unknown>
  durationMs: number
  error?: { message?: string }
  status?: number
}

const createCaptureTransport = (config: Options['config'] = {}) => {
  const transport = mock<(lvl: unknown, msg: unknown, meta?: unknown) => void>(
    () => {}
  )
  const options: Options = {
    config: {
      disableFileLogging: true,
      disableInternalLogger: true,
      transports: [{ log: transport }],
      ...config
    }
  }
  return { options, transport }
}

const recordAt = (
  transport: ReturnType<typeof createCaptureTransport>['transport'],
  index: number
): { level: unknown; meta: CapturedMeta } => {
  const call = transport.mock.calls[index]
  if (!call) {
    throw new Error(`no transport call recorded at index ${index}`)
  }
  return { level: call[0], meta: call[2] as CapturedMeta }
}

const encoder = new TextEncoder()

const generated = function* generated() {
  yield 'a'
}

/** A body that sends `chunks` with `gapMs` between them, then ends or fails. */
const chunked = (
  chunks: string[],
  gapMs: number,
  failWith?: Error
): ReadableStream<Uint8Array> => {
  let sent = 0
  return new ReadableStream<Uint8Array>({
    pull: async controller => {
      await sleep(gapMs)
      if (sent < chunks.length) {
        controller.enqueue(encoder.encode(chunks[sent] ?? ''))
        sent += 1
      } else if (failWith) {
        controller.error(failWith)
      } else {
        controller.close()
      }
    }
  })
}

const eventStream = (body: ReadableStream<Uint8Array>): Response =>
  new Response(body, { headers: { 'content-type': 'text/event-stream' } })

const storedEvents = (): Response =>
  new Response('data: a\n\n', {
    headers: { 'content-type': 'text/event-stream' }
  })

const get = (path: string, signal?: AbortSignal): Request =>
  new Request(`http://localhost${path}`, { signal })

describe('a returned streamed response', () => {
  test('an event-stream response is logged when its body ends', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(logixlysia(options))
      .get('/s', () => eventStream(chunked(['data: a\n\n', 'data: b\n\n'], 20)))

    const response = await app.handle(get('/s'))
    expect(transport).not.toHaveBeenCalled()
    const body = await response.text()
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(body).toBe('data: a\n\ndata: b\n\n')
    expect(transport).toHaveBeenCalledTimes(1)
    const { level, meta } = recordAt(transport, 0)
    expect(level).toBe('INFO')
    expect(meta.status).toBe(200)
    expect(meta.durationMs).toBeGreaterThanOrEqual(50)
  })

  test('an NDJSON response is logged when its body ends', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia().use(logixlysia(options)).get(
      '/s',
      () =>
        new Response(chunked(['{"n":1}\n', '{"n":2}\n'], 20), {
          headers: { 'content-type': 'application/x-ndjson' }
        })
    )

    const response = await app.handle(get('/s'))
    expect(transport).not.toHaveBeenCalled()
    const body = await response.text()
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(body).toBe('{"n":1}\n{"n":2}\n')
    expect(transport).toHaveBeenCalledTimes(1)
    const { level, meta } = recordAt(transport, 0)
    expect(level).toBe('INFO')
    expect(meta.status).toBe(200)
    expect(meta.durationMs).toBeGreaterThanOrEqual(50)
  })

  test('a response with the UI message stream header is held whatever its content type', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia().use(logixlysia(options)).get(
      '/s',
      () =>
        new Response(chunked(['a', 'b'], 10), {
          headers: {
            'content-type': 'text/plain',
            'x-vercel-ai-ui-message-stream': 'v1'
          }
        })
    )

    const response = await app.handle(get('/s'))
    expect(transport).not.toHaveBeenCalled()
    expect(await response.text()).toBe('ab')
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(transport).toHaveBeenCalledTimes(1)
  })

  test.each(['Text/Event-Stream', 'Application/X-NDJSON; charset=utf-8'])(
    'a response of the type %s is held as well',
    async type => {
      const { options, transport } = createCaptureTransport()
      const app = new Elysia().use(logixlysia(options)).get(
        '/s',
        () =>
          new Response(chunked(['a', 'b'], 10), {
            headers: { 'content-type': type }
          })
      )

      const response = await app.handle(get('/s'))
      expect(transport).not.toHaveBeenCalled()
      expect(await response.text()).toBe('ab')
      await waitFor(() => transport.mock.calls.length >= 1)

      expect(transport).toHaveBeenCalledTimes(1)
    }
  )

  test('a body that fails is logged as an error with the status the client got', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(logixlysia(options))
      .get('/s', () =>
        eventStream(chunked(['data: a\n\n'], 10, new Error('mid')))
      )

    const response = await app.handle(get('/s'))
    await response.text().catch(() => '')
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(transport).toHaveBeenCalledTimes(1)
    const { level, meta } = recordAt(transport, 0)
    expect(level).toBe('ERROR')
    expect(transport.mock.calls[0]?.[1]).toBe('mid')
    expect(meta.status).toBe(200)
    expect(meta.error?.message).toBe('mid')
  })

  test('a body the client cancels is logged once, at the cancel', async () => {
    const { options, transport } = createCaptureTransport()
    const chunks = Array.from({ length: 1000 }, () => 'data: a\n\n')
    const app = new Elysia()
      .use(logixlysia(options))
      .get('/s', () => eventStream(chunked(chunks, 10)))

    const response = await app.handle(get('/s'))
    const reader = response.body?.getReader()
    await reader?.read()
    expect(transport).not.toHaveBeenCalled()
    await reader?.cancel()
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(transport).toHaveBeenCalledTimes(1)
    await sleep(30)
    expect(transport).toHaveBeenCalledTimes(1)
  })

  test('a body the client cancels is cancelled at its source', async () => {
    const { options } = createCaptureTransport()
    const reasons: unknown[] = []
    const app = new Elysia().use(logixlysia(options)).get('/s', () =>
      eventStream(
        new ReadableStream<Uint8Array>({
          cancel: reason => {
            reasons.push(reason)
          }
        })
      )
    )

    const response = await app.handle(get('/s'))
    await response.body?.cancel('left')

    expect(reasons).toEqual(['left'])
  })

  test('a request aborted while the body waits is logged', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia().use(logixlysia(options)).get('/s', () =>
      eventStream(
        new ReadableStream<Uint8Array>({
          pull: async controller => {
            controller.enqueue(encoder.encode('data: a\n\n'))
            await neverSettles()
          }
        })
      )
    )
    const controller = new AbortController()

    const response = await app.handle(get('/s', controller.signal))
    await response.body?.getReader().read()
    await sleep(20)
    expect(transport).not.toHaveBeenCalled()
    controller.abort()
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(transport).toHaveBeenCalledTimes(1)
    const { level, meta } = recordAt(transport, 0)
    expect(level).toBe('INFO')
    expect(meta.status).toBe(200)
    expect(meta.durationMs).toBeGreaterThanOrEqual(15)
  })

  test('an abort after the body ended adds no second line', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(logixlysia(options))
      .get('/s', () => eventStream(chunked(['data: a\n\n', 'data: b\n\n'], 20)))
    const controller = new AbortController()

    const response = await app.handle(get('/s', controller.signal))
    await response.text()
    controller.abort()
    await waitFor(() => transport.mock.calls.length >= 1)
    // Leaves the abort time to write a second line, which is the bug.
    await sleep(30)

    expect(transport).toHaveBeenCalledTimes(1)
  })

  test('a request that is over leaves nothing on its signal', async () => {
    const { options } = createCaptureTransport()
    const app = new Elysia()
      .use(logixlysia(options))
      .get('/s', () => eventStream(chunked(['data: a\n\n'], 0)))
    // Bun gives a request the very signal its caller made, and one caller can
    // send many requests with it.
    const request = get('/s', new AbortController().signal)
    const listeners = new Set<unknown>()
    spyOn(request.signal, 'addEventListener').mockImplementation(
      (_type: string, listener: unknown) => {
        listeners.add(listener)
      }
    )
    spyOn(request.signal, 'removeEventListener').mockImplementation(
      (_type: string, listener: unknown) => {
        listeners.delete(listener)
      }
    )

    const response = await app.handle(request)
    expect(listeners.size).toBe(1)
    await response.text()

    expect(listeners.size).toBe(0)
  })

  // A print costs more than all else the id needs, one of a stream up to 10 µs.
  // Nothing else tells an empty `Response` of the app from most with a body, or
  // events that Bun already has from a stream of them.
  test.each(
    (
      [
        ['a text', 0, 0, 'a', () => 'a'],
        ['a number', 0, 0, '5', () => 5],
        ['nothing', 0, 0, '', () => {}],
        ['an object', 0, 0, '{"a":1}', () => ({ a: 1 })],
        ['a text in status()', 0, 0, 'a', () => status(201, 'a')],
        ['an object in status()', 0, 0, '{"a":1}', () => status(201, { a: 1 })],
        ['a generator', 0, 0, 'a', () => generated()],
        ['a stream', 0, 0, 'a', () => chunked(['a'], 0)],
        [
          'a Response with JSON',
          0,
          0,
          '{"a":1}',
          () => Response.json({ a: 1 })
        ],
        ['a 204', 0, 0, '', () => new Response(null, { status: 204 })],
        ['a Response with a text', 0, 0, 'a', () => new Response('a')],
        ['a Response with stored events', 1, 1, 'data: a\n\n', storedEvents],
        ['a Blob', 0, 0, 'a', () => new Blob(['a'])],
        [
          'a Response over a Blob',
          1,
          0,
          'a',
          () => new Response(new Blob(['a']))
        ],
        [
          'a Response with a text and a statusText',
          1,
          0,
          'a',
          () => new Response('a', { statusText: 'Fine' })
        ],
        [
          'a Response with a url',
          1,
          0,
          'a',
          () => fetch(URL.createObjectURL(new Blob(['a'])))
        ],
        [
          'a Response with a stream',
          1,
          0,
          'a',
          () => new Response(chunked(['a'], 0))
        ],
        [
          'a Response with an event stream',
          1,
          1,
          'data: a\n\n',
          () =>
            new Response(chunked(['data: a\n\n'], 0), {
              headers: { 'content-type': 'text/event-stream' }
            })
        ]
      ] as [string, number, number, string, () => unknown][]
    ).flatMap(([name, withId, without, sent, answer]) => [
      [name, withId, true, sent, answer] as const,
      [name, without, false, sent, answer] as const
    ])
  )(
    '%s is printed %i times with requestId: %p',
    async (_name, times, requestId, sent, answer) => {
      const { options } = createCaptureTransport({ requestId })
      const app = new Elysia().use(logixlysia(options)).get('/', () => answer())
      const inspect = spyOn(Bun, 'inspect')
      try {
        const response = await app.handle(new Request('http://localhost/'))

        expect(await response.text()).toBe(sent)
        expect(response.headers.has('x-request-id')).toBe(requestId)
        expect(inspect).toHaveBeenCalledTimes(times)
      } finally {
        inspect.mockRestore()
      }
    }
  )

  test('context merged while the body runs reaches the line', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia().use(logixlysia(options)).get('/s', ({ log }) =>
      eventStream(
        new ReadableStream<Uint8Array>({
          pull: async controller => {
            await sleep(10)
            log.mergeContext({ streamed: true })
            controller.enqueue(encoder.encode('data: a\n\n'))
            controller.close()
          }
        })
      )
    )

    const response = await app.handle(get('/s'))
    await response.text()
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(transport).toHaveBeenCalledTimes(1)
    expect(recordAt(transport, 0).meta.context?.streamed).toBe(true)
  })

  test('a stream of another type is logged at once', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(logixlysia(options))
      .get('/s', () => new Response(chunked(['a', 'b'], 1)))

    const response = await app.handle(get('/s'))

    expect(transport).toHaveBeenCalledTimes(1)
    expect(await response.text()).toBe('ab')
    expect(transport).toHaveBeenCalledTimes(1)
  })

  test('a generator that a hook sends in a stream of its own is logged when it fails', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(logixlysia(options))
      .onAfterHandle(({ response, responseValue }) => {
        const source = (responseValue ?? response) as Generator<string>
        return new Response(
          new ReadableStream({
            pull: async controller => {
              // Elysia 2 shows the hooks an async one.
              const { value } = await source.next()
              controller.enqueue(encoder.encode(value))
            }
          })
        )
      })
      .get('/s', function* generate() {
        yield 'a'
        throw new Error('mid')
      })

    const response = await app.handle(get('/s'))
    expect(transport).not.toHaveBeenCalled()
    await expect(response.text()).rejects.toThrow('mid')
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(transport).toHaveBeenCalledTimes(1)
    const { level, meta } = recordAt(transport, 0)
    expect(level).toBe('ERROR')
    expect(meta.error?.message).toBe('mid')
  })

  test.each<[string, (app: AnyElysia) => AnyElysia]>([
    ['a stored one', app => app.get('/s', storedEvents)],
    [
      'the promise of a stored one',
      // Elysia does not wait for a call it finds behind a condition.
      app =>
        app.get('/s', ({ query }) =>
          query.none ? 'none' : Promise.resolve(storedEvents())
        )
    ]
  ])(
    'an event stream that a hook sends in place of %s is logged when it ends',
    async (_name, route) => {
      const { options, transport } = createCaptureTransport()
      const app = route(
        new Elysia().use(logixlysia(options)).onAfterHandle(async () => {
          // By then the promise has settled.
          await laterTurns()
          return eventStream(chunked(['data: b\n\n'], 1))
        })
      )

      const response = await app.handle(get('/s'))
      expect(transport).not.toHaveBeenCalled()
      expect(await response.text()).toBe('data: b\n\n')
      await waitFor(() => transport.mock.calls.length >= 1)

      expect(transport).toHaveBeenCalledTimes(1)
    }
  )

  test('an encoded event stream is logged at once', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia().use(logixlysia(options)).get(
      '/s',
      () =>
        new Response(new ReadableStream({ pull: () => neverSettles() }), {
          headers: {
            'content-encoding': 'gzip',
            'content-type': 'text/event-stream'
          }
        })
    )

    await app.handle(get('/s'))
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(transport).toHaveBeenCalledTimes(1)
  })

  test('a file response is logged at once and sent unchanged', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(logixlysia(options))
      .get('/f', () => Bun.file(import.meta.path))

    const response = await app.handle(get('/f'))
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(transport).toHaveBeenCalledTimes(1)
    expect(await response.text()).toBe(await Bun.file(import.meta.path).text())
  })

  test('a JSON response is logged at once', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia()
      .use(logixlysia(options))
      .get('/j', () => ({ ok: true }))

    const response = await app.handle(get('/j'))
    await waitFor(() => transport.mock.calls.length >= 1)

    expect(transport).toHaveBeenCalledTimes(1)
    expect(await response.json()).toEqual({ ok: true })
  })

  test('with aot: false the hooks still write one line', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia({ aot: false })
      .use(logixlysia(options))
      .get('/s', () => eventStream(chunked(['data: a\n\n', 'data: b\n\n'], 20)))

    const response = await app.handle(get('/s'))
    await response.text()
    await waitFor(() => transport.mock.calls.length >= 1)
    await sleep(30)

    expect(transport).toHaveBeenCalledTimes(1)
  })
})
