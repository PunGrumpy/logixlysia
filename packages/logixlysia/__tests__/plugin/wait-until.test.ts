import { afterEach, describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type {
  LogLevel,
  SinkErrorContext,
  Transport
} from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { neverSettles } from '../_helpers/never-settles'

interface Delivered {
  level: LogLevel
  message: string
}

const batchingTransport = (gate: Promise<void> = Promise.resolve()) => {
  const buffered: Delivered[] = []
  const sent: Delivered[] = []
  const transport: Transport = {
    flush: async () => {
      await gate
      sent.push(...buffered.splice(0))
    },
    log: (level, message) => {
      buffered.push({ level, message })
    }
  }
  return { sent, transport }
}

const baseConfig = {
  disableFileLogging: true,
  disableInternalLogger: true,
  showStartupMessage: false
} as const

describe('waitUntil', () => {
  test("hands a flush that delivers the request's lines to waitUntil", async () => {
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    const { sent, transport } = batchingTransport(gate.promise)
    const promises: Promise<void>[] = []
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            ...baseConfig,
            transports: [transport],
            waitUntil: promise => promises.push(promise)
          }
        })
      )
      .get('/x', ({ log }) => {
        log.info('inside')
        return 'ok'
      })

    await app.handle(new Request('http://localhost/x'))
    expect(promises).toHaveLength(1)
    expect(sent).toHaveLength(0)
    gate.resolve()
    await promises[0]
    expect(sent).toHaveLength(2)
    expect(sent.some(record => record.message === 'inside')).toBe(true)
  })

  test('is called once per request', async () => {
    const { transport } = batchingTransport()
    const promises: Promise<void>[] = []
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            ...baseConfig,
            transports: [transport],
            waitUntil: promise => promises.push(promise)
          }
        })
      )
      .get('/x', () => 'ok')
    await app.handle(new Request('http://localhost/x'))
    await app.handle(new Request('http://localhost/x'))
    expect(promises).toHaveLength(2)
    await Promise.all(promises)
  })

  test('is called for an excluded path', async () => {
    const { transport } = batchingTransport()
    const promises: Promise<void>[] = []
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            ...baseConfig,
            logFilter: { exclude: ['/x'] },
            transports: [transport],
            waitUntil: promise => promises.push(promise)
          }
        })
      )
      .get('/x', () => 'ok')
    await app.handle(new Request('http://localhost/x'))
    expect(promises).toHaveLength(1)
    await Promise.all(promises)
  })

  test('is called after a job', async () => {
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    const { sent, transport } = batchingTransport(gate.promise)
    const promises: Promise<void>[] = []
    const plugin = logixlysia({
      config: {
        ...baseConfig,
        transports: [transport],
        waitUntil: promise => promises.push(promise)
      }
    })
    await plugin.runJob('job', log => log.info('in job'))
    expect(promises).toHaveLength(1)
    expect(sent).toHaveLength(0)
    gate.resolve()
    await promises[0]
    expect(sent).toHaveLength(2)
    expect(sent.some(record => record.message === 'in job')).toBe(true)
  })

  test('a waitUntil that throws does not affect the response', async () => {
    const { transport } = batchingTransport()
    const failure = new Error('boom')
    const onError = mock((_context: SinkErrorContext) => {})
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            ...baseConfig,
            onError,
            transports: [transport],
            waitUntil: () => {
              throw failure
            }
          }
        })
      )
      .get('/x', () => 'ok')
    const response = await app.handle(new Request('http://localhost/x'))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('ok')
    expect(onError).toHaveBeenCalledWith({ error: failure, sink: 'shutdown' })
  })

  test('does not report a request flush deadline to onError', async () => {
    const onError = mock((_context: SinkErrorContext) => {})
    const promises: Promise<void>[] = []
    const { restore, spies } = spyConsole(['error'])
    try {
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              ...baseConfig,
              flushTimeoutMs: 20,
              onError,
              transports: [{ flush: neverSettles, log: () => {} }],
              waitUntil: promise => promises.push(promise)
            }
          })
        )
        .get('/x', () => 'ok')
      const response = await app.handle(new Request('http://localhost/x'))
      expect(response.status).toBe(200)
      expect(promises).toHaveLength(1)
      await promises[0]
      expect(onError).not.toHaveBeenCalled()
      expect(spies.error).not.toHaveBeenCalled()
    } finally {
      restore()
    }
  })

  test('does not write a request flush deadline to stderr', async () => {
    const promises: Promise<void>[] = []
    const { restore, spies } = spyConsole(['error'])
    try {
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              ...baseConfig,
              flushTimeoutMs: 20,
              transports: [{ flush: neverSettles, log: () => {} }],
              waitUntil: promise => promises.push(promise)
            }
          })
        )
        .get('/x', () => 'ok')
      await app.handle(new Request('http://localhost/x'))
      expect(promises).toHaveLength(1)
      await promises[0]
      expect(spies.error).not.toHaveBeenCalled()
    } finally {
      restore()
    }
  })

  test('without waitUntil nothing is flushed per request', async () => {
    const { sent, transport } = batchingTransport(Promise.resolve())
    const app = new Elysia()
      .use(logixlysia({ config: { ...baseConfig, transports: [transport] } }))
      .get('/x', () => 'ok')
    await app.handle(new Request('http://localhost/x'))
    expect(sent).toHaveLength(0)
  })
})

const VERCEL_REQUEST_CONTEXT = Symbol.for('@vercel/request-context')

const stubRequestContext = (holder: unknown): void => {
  Reflect.set(globalThis, VERCEL_REQUEST_CONTEXT, holder)
}

const stubPlatformWaitUntil = () => {
  const promises: Promise<void>[] = []
  const context = {
    promises,
    waitUntil(promise: Promise<void>) {
      this.promises.push(promise)
    }
  }
  stubRequestContext({ get: () => context })
  return promises
}

describe('waitUntil from the request context', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, VERCEL_REQUEST_CONTEXT)
  })

  test("hands a flush that delivers the request's lines to the context's waitUntil", async () => {
    const promises = stubPlatformWaitUntil()
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    const { sent, transport } = batchingTransport(gate.promise)
    const app = new Elysia()
      .use(logixlysia({ config: { ...baseConfig, transports: [transport] } }))
      .get('/x', ({ log }) => {
        log.info('inside')
        return 'ok'
      })

    await app.handle(new Request('http://localhost/x'))
    expect(promises).toHaveLength(1)
    expect(sent).toHaveLength(0)
    gate.resolve()
    await promises[0]
    expect(sent.filter(record => record.message === 'inside')).toHaveLength(1)
  })

  test('hands over a flush after a job', async () => {
    const promises = stubPlatformWaitUntil()
    const { sent, transport } = batchingTransport()
    const plugin = logixlysia({
      config: { ...baseConfig, transports: [transport] }
    })
    await plugin.runJob('job', log => log.info('in job'))
    expect(promises).toHaveLength(1)
    await promises[0]
    expect(sent.filter(record => record.message === 'in job')).toHaveLength(1)
  })

  test('hands over a flush that settles after a fork', async () => {
    const promises = stubPlatformWaitUntil()
    const { sent, transport } = batchingTransport()
    const app = new Elysia()
      .use(logixlysia({ config: { ...baseConfig, transports: [transport] } }))
      .get('/x', ({ log }) => {
        void log.fork('detached', child => child.info('in fork'))
        return 'ok'
      })

    await app.handle(new Request('http://localhost/x'))
    expect(promises).toHaveLength(2)
    await Promise.all(promises)
    expect(sent.filter(record => record.message === 'in fork')).toHaveLength(1)
  })

  test('a configured waitUntil wins over the context', async () => {
    const platform = stubPlatformWaitUntil()
    const { transport } = batchingTransport()
    const promises: Promise<void>[] = []
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            ...baseConfig,
            transports: [transport],
            waitUntil: promise => promises.push(promise)
          }
        })
      )
      .get('/x', () => 'ok')
    await app.handle(new Request('http://localhost/x'))
    expect(promises).toHaveLength(1)
    expect(platform).toHaveLength(0)
    await Promise.all(promises)
  })

  test.each([
    [
      'get throws',
      {
        get: () => {
          throw new Error('no context')
        }
      }
    ],
    ['get is not a function', { get: 'nope' }],
    ['get returns a string', { get: () => 'junk' }],
    ['waitUntil is not a function', { get: () => ({ waitUntil: 1 }) }],
    ['the holder is a number', 42]
  ])('a context where %s never fails the request', async (_name, holder) => {
    stubRequestContext(holder)
    const { sent, transport } = batchingTransport()
    const onError = mock((_context: SinkErrorContext) => {})
    const app = new Elysia()
      .use(
        logixlysia({
          config: { ...baseConfig, onError, transports: [transport] }
        })
      )
      .get('/x', () => 'ok')
    const response = await app.handle(new Request('http://localhost/x'))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('ok')
    expect(sent).toHaveLength(0)
    expect(onError).not.toHaveBeenCalled()
  })
})
