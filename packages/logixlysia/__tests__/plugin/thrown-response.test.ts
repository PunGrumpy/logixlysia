import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { sleep } from '../_helpers/sleep'

interface CapturedMeta {
  error?: unknown
  status?: number
}

const createCaptureTransport = () => {
  const transport = mock<(lvl: unknown, msg: unknown, meta?: unknown) => void>(
    () => {}
  )
  const options: Options = {
    config: {
      disableFileLogging: true,
      disableInternalLogger: true,
      transports: [{ log: transport }]
    }
  }
  return { options, transport }
}

const onlyLine = (
  transport: ReturnType<typeof createCaptureTransport>['transport']
): [level: unknown, status: unknown, message: unknown, error: unknown] => {
  expect(transport).toHaveBeenCalledTimes(1)
  const [level, message, meta] = transport.mock.calls[0] ?? []
  const { error, status } = (meta ?? {}) as CapturedMeta
  return [level, status, message, error]
}

interface Handles {
  handle: (request: Request) => Promise<Response>
}

// Elysia runs onAfterResponse hooks in a setImmediate after handle() resolves.
const run = async (
  app: Handles,
  path: string
): Promise<{ body: string; status: number }> => {
  const response = await app.handle(new Request(`http://localhost${path}`))
  const body = await response.text()
  await sleep(30)
  return { body, status: response.status }
}

const routes = (options: Options) =>
  new Elysia()
    .use(logixlysia(options))
    .get('/forbidden', () => {
      throw new Response('Forbidden', { status: 403 })
    })
    .get('/down', () => {
      throw new Response('down', { status: 503 })
    })
    .get('/ok', () => {
      throw new Response('ok')
    })
    .get('/boom', () => {
      throw new Error('boom')
    })

describe('logixlysia plugin - thrown Response', () => {
  test('logs a thrown 403 Response as a warning without an error', async () => {
    const { options, transport } = createCaptureTransport()

    const { body, status } = await run(routes(options), '/forbidden')

    expect(status).toBe(403)
    expect(body).toBe('Forbidden')
    expect(onlyLine(transport)).toEqual(['WARNING', 403, '', undefined])
  })

  test('logs a thrown 403 Response the same way with aot off', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia({ aot: false }).use(routes(options))

    // No body check: with aot off, Elysia itself sends a thrown Response's
    // body as empty, plugin or not.
    const { status } = await run(app, '/forbidden')

    expect(status).toBe(403)
    expect(onlyLine(transport)).toEqual(['WARNING', 403, '', undefined])
  })

  test('logs a thrown 403 Response the same way inside group()', async () => {
    const { options, transport } = createCaptureTransport()
    const app = new Elysia().group('/api', group => group.use(routes(options)))

    const { body, status } = await run(app, '/api/forbidden')

    expect(status).toBe(403)
    expect(body).toBe('Forbidden')
    expect(onlyLine(transport)).toEqual(['WARNING', 403, '', undefined])
  })

  test('logs a thrown 503 Response as an error line without an error', async () => {
    const { options, transport } = createCaptureTransport()

    const { status } = await run(routes(options), '/down')

    expect(status).toBe(503)
    const [level, lineStatus, , error] = onlyLine(transport)
    expect([level, lineStatus, error]).toEqual(['ERROR', 503, undefined])
  })

  test('logs a thrown 200 Response as info', async () => {
    const { options, transport } = createCaptureTransport()

    const { status } = await run(routes(options), '/ok')

    expect(status).toBe(200)
    const [level, lineStatus, , error] = onlyLine(transport)
    expect([level, lineStatus, error]).toEqual(['INFO', 200, undefined])
  })

  test('still logs a thrown Error as an error', async () => {
    const { options, transport } = createCaptureTransport()

    const { status } = await run(routes(options), '/boom')

    expect(status).toBe(500)
    const [level, lineStatus, message, error] = onlyLine(transport)
    expect([level, lineStatus, message]).toEqual(['ERROR', 500, 'boom'])
    expect(error).toBeDefined()
  })
})
