import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type {
  LogLevel,
  SinkErrorContext,
  Transport
} from '../../src/interfaces'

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

  test('without waitUntil nothing is flushed per request', async () => {
    const { sent, transport } = batchingTransport(Promise.resolve())
    const app = new Elysia()
      .use(logixlysia({ config: { ...baseConfig, transports: [transport] } }))
      .get('/x', () => 'ok')
    await app.handle(new Request('http://localhost/x'))
    expect(sent).toHaveLength(0)
  })
})
