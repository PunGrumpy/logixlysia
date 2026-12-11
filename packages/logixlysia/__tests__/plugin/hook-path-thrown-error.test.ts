import { describe, expect, mock, test } from 'bun:test'
import { Elysia, status, t } from 'elysia'
import { HttpError, logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

interface CapturedMeta {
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
): { level: unknown; message: unknown; meta: CapturedMeta } => {
  const call = transport.mock.calls[index]
  if (!call) {
    throw new Error(`no transport call recorded at index ${index}`)
  }
  return { level: call[0], message: call[1], meta: call[2] as CapturedMeta }
}

interface Handles {
  handle: (request: Request) => Promise<Response>
}

/** Sends a request, reads the body, and waits for the transport to hold `lines` lines. */
const run = async (
  app: Handles,
  path: string,
  transport: ReturnType<typeof createCaptureTransport>['transport'],
  lines: number,
  init?: RequestInit
): Promise<Response> => {
  const response = await app.handle(
    new Request(`http://localhost${path}`, init)
  )
  await response.text().catch(() => '')
  await waitFor(() => transport.mock.calls.length >= lines)
  return response
}

const emptyJsonBody: RequestInit = {
  body: '{}',
  headers: { 'content-type': 'application/json' },
  method: 'POST'
}

const routes = (options: Options) =>
  new Elysia()
    .use(logixlysia(options))
    .get('/ok', () => 'ok')
    .get('/forbidden', () => status(403, 'no'))
    .get('/boom', () => {
      throw new Error('boom')
    })
    .get('/pay', () => {
      throw new HttpError(402, 'pay')
    })
    .get('/pre', ({ log }) => {
      log.info('pre')
      throw new Error('boom')
    })
    .guard({ body: t.Object({ a: t.Number() }) }, guarded =>
      guarded.post('/body', () => 'ok')
    )

const insideGroup = (options: Options, aot = true): Handles =>
  new Elysia({ aot }).group('/api', group => group.use(routes(options)))

const insideGuard = (options: Options, aot = true): Handles =>
  new Elysia({ aot }).guard({}, guarded =>
    guarded.group('/api', group => group.use(routes(options)))
  )

const remapped = (options: Options, aot: boolean): Handles =>
  new Elysia({ aot })
    .onError(({ set }) => {
      set.status = 503
      return 'down'
    })
    .group('/api', group => group.use(routes(options)))

const layouts = [
  ['group()', insideGroup],
  ['guard()', insideGuard]
] as const

describe('logixlysia plugin - a thrown error on the hook path', () => {
  for (const [name, build] of layouts) {
    test(`inside ${name}, a thrown Error writes one ERROR line`, async () => {
      const { options, transport } = createCaptureTransport()

      const response = await run(build(options), '/api/boom', transport, 1)

      expect(response.status).toBe(500)
      expect(transport).toHaveBeenCalledTimes(1)
      const { level, message, meta } = recordAt(transport, 0)
      expect(level).toBe('ERROR')
      expect(meta.status).toBe(500)
      expect(message).toBe('boom')
    })

    test(`inside ${name}, a thrown HttpError writes one line with its status`, async () => {
      const { options, transport } = createCaptureTransport()

      const response = await run(build(options), '/api/pay', transport, 1)

      expect(response.status).toBe(402)
      expect(transport).toHaveBeenCalledTimes(1)
      const { level, meta } = recordAt(transport, 0)
      expect(level).toBe('WARNING')
      expect(meta.status).toBe(402)
    })

    test(`inside ${name}, a body that fails its schema writes one 422 line`, async () => {
      const { options, transport } = createCaptureTransport()

      const response = await run(
        build(options),
        '/api/body',
        transport,
        1,
        emptyJsonBody
      )

      expect(response.status).toBe(422)
      expect(transport).toHaveBeenCalledTimes(1)
      const { level, meta } = recordAt(transport, 0)
      expect(level).toBe('WARNING')
      expect(meta.status).toBe(422)
    })

    test(`inside ${name}, a line logged before the throw comes before the error line`, async () => {
      const { options, transport } = createCaptureTransport()

      await run(build(options), '/api/pre', transport, 2)

      expect(transport).toHaveBeenCalledTimes(2)
      expect(recordAt(transport, 0).message).toBe('pre')
      const { level, message, meta } = recordAt(transport, 1)
      expect(level).toBe('ERROR')
      expect(meta.status).toBe(500)
      expect(message).toBe('boom')
    })

    test(`inside ${name}, a request that does not throw still writes one line`, async () => {
      const { options, transport } = createCaptureTransport()
      const app = build(options)

      await run(app, '/api/ok', transport, 1)

      expect(transport).toHaveBeenCalledTimes(1)
      expect(recordAt(transport, 0).level).toBe('INFO')
      expect(recordAt(transport, 0).meta.status).toBe(200)

      const response = await run(app, '/api/forbidden', transport, 2)

      expect(response.status).toBe(403)
      expect(transport).toHaveBeenCalledTimes(2)
      expect(recordAt(transport, 1).level).toBe('WARNING')
      expect(recordAt(transport, 1).meta.status).toBe(403)
    })
  }

  test('inside group() with aot: false, a thrown Error writes one line', async () => {
    const { options, transport } = createCaptureTransport()

    const response = await run(
      insideGroup(options, false),
      '/api/boom',
      transport,
      1
    )

    expect(response.status).toBe(500)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(recordAt(transport, 0).level).toBe('ERROR')
    expect(recordAt(transport, 0).meta.status).toBe(500)
  })

  test('inside group() with aot: false, a thrown HttpError writes one line', async () => {
    const { options, transport } = createCaptureTransport()

    const response = await run(
      insideGroup(options, false),
      '/api/pay',
      transport,
      1
    )

    expect(response.status).toBe(402)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(recordAt(transport, 0).meta.status).toBe(402)
  })

  test('inside group() with aot: false, a body that fails its schema writes one line', async () => {
    const { options, transport } = createCaptureTransport()

    const response = await run(
      insideGroup(options, false),
      '/api/body',
      transport,
      1,
      emptyJsonBody
    )

    expect(response.status).toBe(422)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(recordAt(transport, 0).meta.status).toBe(422)
  })

  for (const aot of [true, false]) {
    test(`with aot: ${aot}, the line has the status an app-level onError answered with`, async () => {
      const { options, transport } = createCaptureTransport()

      const response = await run(
        remapped(options, aot),
        '/api/boom',
        transport,
        1
      )

      expect(response.status).toBe(503)
      expect(transport).toHaveBeenCalledTimes(1)
      expect(recordAt(transport, 0).meta.status).toBe(response.status)
    })
  }

  test('an error hook after the plugin that answers synchronously sets the status on the line', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia().group('/api', group =>
      group
        .use(logixlysia(options))
        .onError(({ set }) => {
          set.status = 503
          return 'down'
        })
        .get('/boom', () => {
          throw new Error('boom')
        })
    )

    const response = await run(app, '/api/boom', transport, 1)

    expect(response.status).toBe(503)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(recordAt(transport, 0).meta.status).toBe(503)
  })

  // The line is written before this hook answers, so it carries the status known then.
  test('an error hook after the plugin that awaits before answering still gets exactly one line', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia().group('/api', group =>
      group
        .use(logixlysia(options))
        .onError(async ({ set }) => {
          await sleep(5)
          set.status = 503
          return 'down'
        })
        .get('/boom', () => {
          throw new Error('boom')
        })
    )

    const response = await run(app, '/api/boom', transport, 1)

    expect(response.status).toBe(503)
    expect(transport).toHaveBeenCalledTimes(1)
    const { level, message } = recordAt(transport, 0)
    expect(level).toBe('ERROR')
    expect(message).toBe('boom')
  })
})
