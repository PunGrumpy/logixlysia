import { afterEach, describe, expect, mock, test } from 'bun:test'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Elysia, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import type {
  LogLevel,
  Options,
  RequestScopedLogger,
  SinkErrorContext,
  Transport
} from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { isElysia2 } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'
import { neverSettles } from '../_helpers/never-settles'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'
import { watchTimers } from '../adapters/helpers'

const encoder = new TextEncoder()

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

/** An event stream that sends one event, then waits until the client leaves. */
const waitingEventStream = (): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      pull: async controller => {
        controller.enqueue(encoder.encode('data: a\n\n'))
        await neverSettles()
      }
    }),
    { headers: { 'content-type': 'text/event-stream' } }
  )

const loggingEnricherPlugin = (promises: Promise<void>[]) => {
  const { transport } = batchingTransport()
  const plugin = logixlysia({
    config: {
      ...baseConfig,
      enrichers: [
        {
          response: ({ request }) => {
            plugin.store.logger.info(request, 'from enricher')
          }
        }
      ],
      transports: [transport],
      waitUntil: promise => promises.push(promise)
    }
  })
  return plugin
}

/**
 * A plugin on a platform that freezes the function once the answer is out and
 * every promise `waitUntil` got has settled. `answer` ends at that moment.
 */
const freezingPlatform = () => {
  const promises: Promise<void>[] = []
  const settleAll = async (): Promise<void> => {
    const { length } = promises
    await Promise.all(promises)
    if (promises.length > length) {
      await settleAll()
    }
  }
  return {
    answer: async (app: AnyElysia, request: Request): Promise<void> => {
      try {
        const response: Response = await app.handle(request)
        await response.text()
      } catch {
        // Bun answers 500 for it.
      }
      await settleAll()
    },
    plugin: (transport: Transport, config?: Options['config']) =>
      logixlysia({
        config: {
          ...baseConfig,
          ...config,
          transports: [transport],
          waitUntil: promise => promises.push(promise)
        }
      }),
    promises
  }
}

const throwing = (): never => {
  throw new Error('boom')
}

/** What Elysia tells some layouts too late for a line before the answer. */
const lateEndings: [string, (app: AnyElysia) => AnyElysia, RequestInit?][] = [
  ['an error', app => app.get('/', throwing)],
  ['a returned error', app => app.get('/', () => new Error('boom'))],
  [
    'a body that does not parse',
    app => app.post('/', ({ body }) => body),
    {
      body: '{',
      headers: { 'content-type': 'application/json' },
      method: 'POST'
    }
  ],
  [
    'a promise from an unawaited branch',
    app => app.get('/', ({ query }) => (query.a ? 'a' : Promise.resolve('b')))
  ],
  [
    'a rejected one',
    app =>
      app.get('/', ({ query }) =>
        query.a ? 'a' : Promise.reject(new Error('boom'))
      )
  ]
]

/** Two apps in one, where the second is a module that has its own plugin. */
const modules = (first: AnyElysia, second: AnyElysia): AnyElysia =>
  new Elysia()
    .use(new Elysia().use(first).get('/first', () => 'ok'))
    .use(second)

const twoInstances: [
  string,
  (first: AnyElysia, second: AnyElysia) => AnyElysia
][] = [
  ['two modules', modules],
  [
    'a group and a module',
    (first, second) =>
      new Elysia()
        .group('', group => group.use(first).get('/first', () => 'ok'))
        .use(second)
  ],
  [
    'the app and a module',
    (first, second) => new Elysia().use(first).use(second)
  ]
]

const deny = () => status(401)

/** The hooks that can answer before a handler runs. */
const answeringHooks: Record<string, (app: AnyElysia) => AnyElysia> = {
  beforeHandle: app => app.onBeforeHandle(deny),
  derive: app => app.derive(deny),
  // Elysia 2 has no `resolve`.
  ...(!isElysia2 && {
    macro: app =>
      app.macro({ auth: { resolve: deny } }).guard({ auth: true } as object),
    resolve: app => app.resolve(deny)
  })
}

/** Serves a route of a second instance, which logs through the first one. */
const serveSecond = async (
  handle: (say: () => void) => unknown,
  config?: Options['config']
) => {
  const { answer, plugin, promises } = freezingPlatform()
  const first = batchingTransport()
  const second = batchingTransport()
  const firstPlugin = plugin(first.transport, config)
  const app = new Elysia()
    .use(new Elysia().use(firstPlugin).get('/first', () => 'ok'))
    .use(
      new Elysia()
        .use(plugin(second.transport))
        .get('/second', ({ request }) =>
          handle(() => firstPlugin.store.logger.info(request, 'mine'))
        )
    )
  await answer(app, new Request('http://localhost/second'))
  expect(second.sent).toHaveLength(1)
  return { calls: promises.length, sent: first.sent }
}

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

  // Elysia runs no hook that opens such a request in a later module.
  test.each(layouts)(
    'is called once for a body that does not parse, %s',
    async (_layout, build) => {
      const { sent, transport } = batchingTransport()
      const promises: Promise<void>[] = []
      const app = build({
        before: elysia => elysia,
        plugin: () =>
          logixlysia({
            config: {
              ...baseConfig,
              transports: [transport],
              waitUntil: promise => promises.push(promise)
            }
          }),
        routes: elysia => elysia.post('/', ({ body }) => body)
      })
      await app.handle(
        new Request('http://localhost/', {
          body: '{',
          headers: { 'content-type': 'application/json' },
          method: 'POST'
        })
      )
      await waitFor(() => promises.length > 0)
      await sleep(5)
      expect(promises).toHaveLength(1)
      await promises[0]
      expect(sent).toHaveLength(1)
    }
  )

  test.each(
    layouts.flatMap(([layout, build]) =>
      lateEndings.map(([ending, routes, init]) => ({
        build,
        ending,
        init,
        layout,
        routes
      }))
    )
  )(
    'knows of the line of $ending before the answer is out, $layout',
    async ({ build, init, routes }) => {
      const { answer, plugin } = freezingPlatform()
      const { sent, transport } = batchingTransport()
      const app = build({
        before: elysia => elysia,
        plugin: () => plugin(transport),
        routes
      })
      await answer(app, new Request('http://localhost/', init))
      expect(sent).toHaveLength(1)
    }
  )

  test.each(
    twoInstances.flatMap(([layout, build]) =>
      ['/own', '/own-error', '/missing'].map(path => ({ build, layout, path }))
    )
  )(
    'knows of the line of $path before the answer is out, $layout',
    async ({ build, path }) => {
      const { answer, plugin } = freezingPlatform()
      const { sent, transport } = batchingTransport()
      const second = new Elysia().use(plugin(transport))
      const app = build(plugin(transport), second)
        .get('/own', () => 'ok')
        .get('/own-error', throwing)
      await answer(app, new Request(`http://localhost${path}`))
      expect(sent).toHaveLength(1)
    }
  )

  test.each(
    twoInstances.flatMap(([layout, build]) =>
      Object.entries(answeringHooks).map(([hook, answering]) => ({
        answering,
        build,
        hook,
        layout
      }))
    )
  )(
    "what a module's own $hook answers is handed over with the answer, $layout",
    async ({ answering, build }) => {
      const { plugin, promises } = freezingPlatform()
      const first = batchingTransport()
      const own = batchingTransport()
      const app = build(
        plugin(first.transport),
        answering(new Elysia().use(plugin(own.transport))).get(
          '/second',
          () => 'not reached'
        )
      )
      await app.handle(new Request('http://localhost/second'))
      await Promise.all(promises)
      expect([...first.sent, ...own.sent]).toEqual([
        { level: 'WARNING', message: '' }
      ])
      expect(promises).toHaveLength(1)
    }
  )

  describe("a route of another instance that logs through the first one's logger", () => {
    const mine: Delivered = { level: 'INFO', message: 'mine' }

    test('from its handler', async () => {
      const served = await serveSecond(say => {
        say()
        return 'ok'
      })
      expect(served).toEqual({ calls: 2, sent: [mine] })
    })

    test('from its body, after the line', async () => {
      const served = await serveSecond(say => {
        const chunks = [encoder.encode('a')]
        const body = new ReadableStream<Uint8Array>({
          pull: controller => {
            const chunk = chunks.pop()
            if (chunk) {
              controller.enqueue(chunk)
              return
            }
            say()
            controller.close()
          }
        })
        return new Response(body, { headers: { 'content-type': 'text/plain' } })
      })
      expect(served).toEqual({ calls: 2, sent: [mine] })
    })

    test('and sampling holds the line until the end', async () => {
      const served = await serveSecond(
        say => {
          say()
          return 'ok'
        },
        { sampling: { head: { INFO: 0 }, tail: { paths: ['/second'] } } }
      )
      expect(served).toEqual({ calls: 2, sent: [mine] })
    })

    test('not at all', async () => {
      const served = await serveSecond(() => 'ok')
      expect(served).toEqual({ calls: 1, sent: [] })
    })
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

  // The timer of a deadline holds the process.
  test('a flush that settles in time leaves no timer behind', async () => {
    const flushTimeoutMs = 60_000
    const { transport } = batchingTransport()
    const promises: Promise<void>[] = []
    const clock = watchTimers(flushTimeoutMs)
    try {
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              ...baseConfig,
              flushTimeoutMs,
              transports: [transport],
              waitUntil: promise => promises.push(promise)
            }
          })
        )
        .get('/x', () => 'ok')
      await app.handle(new Request('http://localhost/x'))
      await promises[0]
      expect(clock.timers.map(({ cleared }) => cleared)).toEqual([true])
    } finally {
      clock.restore()
    }
  })

  test('flushes a line written after the access line', async () => {
    const { sent, transport } = batchingTransport()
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
        let pulls = 0
        const body = new ReadableStream<Uint8Array>({
          pull: controller => {
            pulls += 1
            if (pulls === 1) {
              controller.enqueue(encoder.encode('a'))
              return
            }
            log.info('late line')
            controller.close()
          }
        })
        return new Response(body, { headers: { 'content-type': 'text/plain' } })
      })

    const response = await app.handle(new Request('http://localhost/x'))
    expect(promises).toHaveLength(1)
    await promises[0]
    expect(await response.text()).toBe('a')
    await Promise.all(promises)
    expect(sent.filter(record => record.message === 'late line')).toHaveLength(
      1
    )
  })

  test('hands off once for several late lines written together', async () => {
    const { sent, transport } = batchingTransport()
    const promises: Promise<void>[] = []
    const plugin = logixlysia({
      config: {
        ...baseConfig,
        transports: [transport],
        waitUntil: promise => promises.push(promise)
      }
    })
    let late: (() => void) | undefined
    await plugin.runJob('job', log => {
      late = () => {
        log.info('late one')
        log.info('late two')
      }
    })
    expect(promises).toHaveLength(1)
    await promises[0]
    late?.()
    await sleep(0)
    expect(promises).toHaveLength(2)
    await Promise.all(promises)
    expect(
      sent.filter(record => record.message.startsWith('late'))
    ).toHaveLength(2)
  })

  test('a flush that logs does not hand off again and again', async () => {
    const promises: Promise<void>[] = []
    let jobLog: RequestScopedLogger | undefined
    const transport: Transport = {
      flush: async () => {
        await sleep(1)
        jobLog?.info('from flush')
      },
      log: () => {}
    }
    const plugin = logixlysia({
      config: {
        ...baseConfig,
        transports: [transport],
        waitUntil: promise => promises.push(promise)
      }
    })
    await plugin.runJob('job', log => {
      jobLog = log
    })
    jobLog?.info('late')
    await sleep(100)
    expect(promises).toHaveLength(2)
    await Promise.all(promises)
  })

  test('hands off a late line a timer started by a flush writes after it settles', async () => {
    const promises: Promise<void>[] = []
    const buffered: string[] = []
    const sent: string[] = []
    let jobLog: RequestScopedLogger | undefined
    let timerStarted = false
    const transport: Transport = {
      flush: () => {
        sent.push(...buffered.splice(0))
        if (!timerStarted) {
          timerStarted = true
          setTimeout(() => jobLog?.info('from timer'), 5)
        }
      },
      log: (_level, message) => {
        buffered.push(message)
      }
    }
    const plugin = logixlysia({
      config: {
        ...baseConfig,
        transports: [transport],
        waitUntil: promise => promises.push(promise)
      }
    })
    await plugin.runJob('job', log => {
      jobLog = log
    })
    await promises[0]
    await waitFor(() => buffered.includes('from timer'))
    await sleep(0)

    expect(promises).toHaveLength(2)
    await Promise.all(promises)
    expect(sent).toContain('from timer')
  })

  test('a flush that re-arms a logging timer each time hands off only once more', async () => {
    const promises: Promise<void>[] = []
    let jobLog: RequestScopedLogger | undefined
    // Caps the chain so the test ends even when it is not bounded.
    let timersLeft = 5
    const transport: Transport = {
      flush: () => {
        if (timersLeft > 0) {
          timersLeft -= 1
          setTimeout(() => jobLog?.info('from timer'), 2)
        }
      },
      log: () => {}
    }
    const plugin = logixlysia({
      config: {
        ...baseConfig,
        transports: [transport],
        waitUntil: promise => promises.push(promise)
      }
    })
    await plugin.runJob('job', log => {
      jobLog = log
    })
    await sleep(100)

    expect(promises).toHaveLength(2)
    await Promise.all(promises)
  })

  test('hands off a late line written while an earlier late flush runs', async () => {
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
    let jobLog: RequestScopedLogger | undefined
    await plugin.runJob('job', log => {
      jobLog = log
    })
    jobLog?.info('late one')
    await sleep(0)
    jobLog?.info('late two')
    await sleep(0)
    expect(promises).toHaveLength(3)
    gate.resolve()
    await Promise.all(promises)
    expect(sent.filter(record => record.message === 'late two')).toHaveLength(1)
  })

  test('a line a response enricher writes adds no hand-off to a request', async () => {
    const promises: Promise<void>[] = []
    const app = new Elysia()
      .use(loggingEnricherPlugin(promises))
      .get('/x', () => 'ok')
    await app.handle(new Request('http://localhost/x'))
    await sleep(0)
    expect(promises).toHaveLength(1)
    await Promise.all(promises)
  })

  test('a line a response enricher writes adds no hand-off to a job', async () => {
    const promises: Promise<void>[] = []
    await loggingEnricherPlugin(promises).runJob('job', () => {})
    await sleep(0)
    expect(promises).toHaveLength(1)
    await Promise.all(promises)
  })

  test('a late line that sampling drops hands off nothing', async () => {
    const { transport } = batchingTransport()
    const promises: Promise<void>[] = []
    const plugin = logixlysia({
      config: {
        ...baseConfig,
        sampling: { head: { INFO: 0 } },
        transports: [transport],
        waitUntil: promise => promises.push(promise)
      }
    })
    let jobLog: RequestScopedLogger | undefined
    await plugin.runJob('job', log => {
      jobLog = log
    })
    jobLog?.info('dropped')
    await sleep(0)
    expect(promises).toHaveLength(1)
    await Promise.all(promises)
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

/**
 * Like the real one, the context belongs to the request's async context: code
 * that runs outside it, such as an abort listener, gets no `waitUntil`.
 */
const stubScopedPlatformWaitUntil = () => {
  const storage = new AsyncLocalStorage<{
    waitUntil: (promise: Promise<void>) => void
  }>()
  stubRequestContext({ get: () => storage.getStore() })
  const promises: Promise<void>[] = []
  const handedTo: string[] = []
  const inInvocation = <T>(invocation: string, run: () => T): T =>
    storage.run(
      {
        waitUntil: promise => {
          promises.push(promise)
          handedTo.push(invocation)
        }
      },
      run
    )
  const handle =
    (app: { handle: (request: Request) => Promise<Response> }) =>
    (request: Request): Promise<Response> =>
      inInvocation('request', () => app.handle(request))
  return { handedTo, handle, inInvocation, promises }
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

  test('hands over a flush when the client cuts an event stream', async () => {
    const { handle, promises } = stubScopedPlatformWaitUntil()
    const { sent, transport } = batchingTransport()
    const app = new Elysia()
      .use(logixlysia({ config: { ...baseConfig, transports: [transport] } }))
      .get(
        '/s',
        () =>
          new Response(
            new ReadableStream<Uint8Array>({
              pull: async controller => {
                controller.enqueue(encoder.encode('data: a\n\n'))
                await neverSettles()
              }
            }),
            { headers: { 'content-type': 'text/event-stream' } }
          )
      )
    const controller = new AbortController()
    const response = await handle(app)(
      new Request('http://localhost/s', { signal: controller.signal })
    )
    await response.body?.getReader().read()
    expect(promises).toHaveLength(0)
    controller.abort()
    await waitFor(() => promises.length > 0)

    expect(promises).toHaveLength(1)
    await Promise.all(promises)
    expect(sent).toHaveLength(1)
  })

  test('hands over a flush when the client cuts a generator', async () => {
    const { handle, promises } = stubScopedPlatformWaitUntil()
    const { sent, transport } = batchingTransport()
    const app = new Elysia()
      .use(logixlysia({ config: { ...baseConfig, transports: [transport] } }))
      .get('/s', async function* waitForever() {
        yield 'a'
        await neverSettles()
      })
    const controller = new AbortController()
    const response = await handle(app)(
      new Request('http://localhost/s', { signal: controller.signal })
    )
    await response.body?.getReader().read()
    expect(promises).toHaveLength(0)
    controller.abort()
    await waitFor(() => promises.length > 0)

    expect(promises).toHaveLength(1)
    await Promise.all(promises)
    expect(sent).toHaveLength(1)
  })

  test('a request logged to before its invocation hands over to that invocation', async () => {
    const { handle, promises } = stubScopedPlatformWaitUntil()
    const { sent, transport } = batchingTransport()
    const plugin = logixlysia({
      config: { ...baseConfig, transports: [transport] }
    })
    const app = new Elysia().use(plugin).get('/x', () => 'ok')
    const request = new Request('http://localhost/x')
    plugin.store.logger.info(request, 'before')

    await handle(app)(request)
    expect(promises).toHaveLength(1)
    await Promise.all(promises)
    expect(sent).toHaveLength(2)
  })

  test('a reused Request hands one flush to each invocation', async () => {
    const { handedTo, inInvocation, promises } = stubScopedPlatformWaitUntil()
    const { transport } = batchingTransport()
    const app = new Elysia()
      .use(logixlysia({ config: { ...baseConfig, transports: [transport] } }))
      .get('/x', async ({ log }) => {
        log.info('in route')
        await sleep(0)
        log.info('a tick later')
        return 'ok'
      })
    const request = new Request('http://localhost/x')

    await inInvocation('A', () => app.handle(request))
    await inInvocation('B', () => app.handle(request))
    await sleep(0)
    expect(handedTo).toEqual(['A', 'B'])
    await Promise.all(promises)
  })

  test("a cut seen in another request's context hands over to its own request", async () => {
    const { handedTo, inInvocation, promises } = stubScopedPlatformWaitUntil()
    const { transport } = batchingTransport()
    const app = new Elysia()
      .use(logixlysia({ config: { ...baseConfig, transports: [transport] } }))
      .get('/s', () => waitingEventStream())
    const controller = new AbortController()
    const response = await inInvocation('A', () =>
      app.handle(
        new Request('http://localhost/s', { signal: controller.signal })
      )
    )
    await response.body?.getReader().read()
    inInvocation('B', () => controller.abort())
    await waitFor(() => promises.length > 0)

    expect(handedTo).toEqual(['A'])
    await Promise.all(promises)
  })

  test('a context seen only as the request enters still gets a cut stream its flush', async () => {
    const promises: Promise<void>[] = []
    const context = {
      waitUntil: (promise: Promise<void>) => promises.push(promise)
    }
    let lookups = 0
    stubRequestContext({
      get: () => {
        lookups += 1
        return lookups === 1 ? context : undefined
      }
    })
    const { sent, transport } = batchingTransport()
    const app = new Elysia()
      .use(logixlysia({ config: { ...baseConfig, transports: [transport] } }))
      .get('/s', () => waitingEventStream())
    const controller = new AbortController()
    const response = await app.handle(
      new Request('http://localhost/s', { signal: controller.signal })
    )
    await response.body?.getReader().read()
    controller.abort()
    await waitFor(() => promises.length > 0)

    expect(promises).toHaveLength(1)
    await Promise.all(promises)
    expect(sent).toHaveLength(1)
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
