import { describe, expect, setSystemTime, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia, useLogger } from '../../src'
import type { Options } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryRecord, MemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

type Config = NonNullable<Options['config']>

const config = (memory: MemoryTransport, extra: Partial<Config> = {}) => ({
  config: {
    disableFileLogging: true,
    disableInternalLogger: true,
    transports: [memory],
    ...extra
  }
})

interface Handles {
  handle: (request: Request) => Promise<Response>
}

const send = async (
  app: Handles,
  path: string
): Promise<{ body: string; status: number }> => {
  const response = await app.handle(new Request(`http://localhost${path}`))
  return { body: await response.text(), status: response.status }
}

const forkRecords = (memory: MemoryTransport, label: string): MemoryRecord[] =>
  memory.filter(
    record => record.method === 'JOB' && record.path === `/${label}`
  )

/** The fork's final line: the one with a status. */
const forkLine = (
  memory: MemoryTransport,
  label: string
): MemoryRecord | undefined =>
  forkRecords(memory, label).find(record => record.status !== undefined)

const parentLine = (
  memory: MemoryTransport,
  path: string
): MemoryRecord | undefined =>
  memory.find(record => record.path === path && record.status !== undefined)

const useMarkVia = (): void => {
  useLogger().mergeContext({ via: 'useLogger' })
}

describe('log.fork()', () => {
  test('a fork writes one JOB line when fn settles', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup', ({ log }) => {
        void log.fork('send-email', async child => {
          await sleep(5)
          child.mergeContext({ to: 'a' })
        })
        return 'ok'
      })

    await send(app, '/signup')
    await waitFor(() => forkLine(memory, 'send-email') !== undefined)

    expect(forkRecords(memory, 'send-email')).toHaveLength(1)
    const line = forkLine(memory, 'send-email')
    expect(line?.level).toBe('INFO')
    expect(line?.method).toBe('JOB')
    expect(line?.meta.request).toMatchObject({
      url: 'http://logixlysia.local/send-email'
    })
    expect(line?.status).toBe(200)
    expect(line?.context.to).toBe('a')
  })

  test('a fork label is written as given', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup', ({ log }) => {
        void log.fork('send email/../now', () => {})
        return 'ok'
      })

    await send(app, '/signup')
    await waitFor(() => forkLine(memory, 'send email/../now') !== undefined)

    expect(forkLine(memory, 'send email/../now')?.meta.request).toMatchObject({
      url: 'http://logixlysia.local/send email/../now'
    })
  })

  test("the request's line does not wait for the fork", async () => {
    const memory = createMemoryTransport()
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup', ({ log }) => {
        void log.fork('held', () => gate.promise)
        return 'ok'
      })

    await send(app, '/signup')
    await waitFor(() => parentLine(memory, '/signup') !== undefined)

    expect(parentLine(memory, '/signup')).toBeDefined()
    expect(forkLine(memory, 'held')).toBeUndefined()

    gate.resolve()
    await waitFor(() => forkLine(memory, 'held') !== undefined)
    expect(forkLine(memory, 'held')?.status).toBe(200)
  })

  test("with request ids on, the fork's lines carry parentRequestId", async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory, { requestId: {} })))
      .get('/signup', ({ log }) => {
        void log.fork('send-email', child => {
          child.info('step')
        })
        return 'ok'
      })

    await send(app, '/signup')
    await waitFor(
      () =>
        forkLine(memory, 'send-email') !== undefined &&
        parentLine(memory, '/signup') !== undefined
    )

    const parentId = parentLine(memory, '/signup')?.requestId
    expect(typeof parentId).toBe('string')
    const lines = forkRecords(memory, 'send-email')
    expect(lines.map(line => line.message)).toEqual(['step', ''])
    for (const line of lines) {
      expect(line.context.parentRequestId).toBe(parentId)
      expect(typeof line.requestId).toBe('string')
      expect(line.requestId).not.toBe(parentId)
    }
  })

  test("with request ids off, the fork's line carries the parent's method and path", async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/users/:id', ({ log }) => {
        void log.fork('send-email', () => {})
        return 'ok'
      })

    await send(app, '/users/42?x=1')
    await waitFor(() => forkLine(memory, 'send-email') !== undefined)

    const line = forkLine(memory, 'send-email')
    expect(line?.context.parentRequest).toEqual({
      method: 'GET',
      path: '/users/42'
    })
    expect(line?.context).not.toHaveProperty('parentRequestId')
  })

  test("useLogger() inside fn returns the fork's logger", async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup', ({ log }) => {
        void log.fork('send-email', async () => {
          await sleep(1)
          useMarkVia()
        })
        return 'ok'
      })

    await send(app, '/signup')
    await waitFor(
      () =>
        forkLine(memory, 'send-email') !== undefined &&
        parentLine(memory, '/signup') !== undefined
    )

    expect(forkLine(memory, 'send-email')?.context.via).toBe('useLogger')
    expect(parentLine(memory, '/signup')?.context).not.toHaveProperty('via')
  })

  test('the handler keeps its own logger after a fork', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory, { useAsyncLocalStorage: true })))
      .get('/signup', ({ log }) => {
        void log.fork('side', async () => {
          await sleep(1)
        })
        useLogger().mergeContext({ parentOnly: true })
        return 'ok'
      })

    await send(app, '/signup')
    await waitFor(
      () =>
        forkLine(memory, 'side') !== undefined &&
        parentLine(memory, '/signup') !== undefined
    )

    expect(parentLine(memory, '/signup')?.context.parentOnly).toBe(true)
    expect(forkLine(memory, 'side')?.context).not.toHaveProperty('parentOnly')
  })

  test('a fork that throws writes an ERROR line and its promise resolves', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup', async ({ log }) => {
        const result = await log.fork('boom', () => {
          throw new Error('smtp down')
        })
        return String(result)
      })

    const response = await send(app, '/signup')
    await waitFor(() => parentLine(memory, '/signup') !== undefined)

    expect(response).toEqual({ body: 'undefined', status: 200 })
    const line = forkLine(memory, 'boom')
    expect(line?.level).toBe('ERROR')
    expect(line?.status).toBe(500)
    expect(line?.error?.message).toBe('smtp down')
    const parent = parentLine(memory, '/signup')
    expect(parent?.level).toBe('INFO')
    expect(parent?.status).toBe(200)
  })

  test('a fork whose async fn rejects writes an ERROR line and its promise resolves', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup', async ({ log }) => {
        const result = await log.fork('boom', async () => {
          await sleep(1)
          throw new Error('later')
        })
        return String(result)
      })

    const response = await send(app, '/signup')
    await waitFor(() => parentLine(memory, '/signup') !== undefined)

    expect(response).toEqual({ body: 'undefined', status: 200 })
    const line = forkLine(memory, 'boom')
    expect(line?.level).toBe('ERROR')
    expect(line?.status).toBe(500)
    expect(line?.error?.message).toBe('later')
    expect(parentLine(memory, '/signup')?.level).toBe('INFO')
  })

  test("waitUntil is called when the fork starts, with a promise that settles after the fork's line", async () => {
    const memory = createMemoryTransport()
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    const promises: Promise<void>[] = []
    const app = new Elysia()
      .use(
        logixlysia(
          config(memory, {
            waitUntil: promise => {
              promises.push(promise)
            }
          })
        )
      )
      .get('/signup', ({ log }) => {
        void log.fork('slow', () => gate.promise)
        return String(promises.length)
      })

    const response = await send(app, '/signup')
    expect(response.body).toBe('1')

    const pending = Symbol('pending')
    const early = await Promise.race([
      promises[0],
      sleep(20).then(() => pending)
    ])
    expect(early).toBe(pending)
    expect(forkLine(memory, 'slow')).toBeUndefined()

    gate.resolve()
    await Promise.all(promises)
    expect(forkLine(memory, 'slow')).toBeDefined()
  })

  test('a waitUntil that throws is reported and the fork still runs', async () => {
    const memory = createMemoryTransport()
    const failure = new Error('no execution context')
    const reported: unknown[] = []
    const app = new Elysia()
      .use(
        logixlysia(
          config(memory, {
            onError: context => {
              reported.push(context)
            },
            waitUntil: () => {
              throw failure
            }
          })
        )
      )
      .get('/signup', ({ log }) => {
        void log.fork('detached', child => {
          child.mergeContext({ ran: true })
        })
        return 'ok'
      })

    const response = await send(app, '/signup')
    await waitFor(() => forkLine(memory, 'detached') !== undefined)

    expect(response).toEqual({ body: 'ok', status: 200 })
    expect(forkLine(memory, 'detached')?.context).toMatchObject({ ran: true })
    expect(reported).toContainEqual({ error: failure, sink: 'shutdown' })
  })

  test('fn runs up to its first await before fork returns', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup', ({ log }) => {
        let started = false
        void log.fork('eager', async () => {
          started = true
          await sleep(1)
        })
        return String(started)
      })

    const response = await send(app, '/signup')
    await waitFor(() => forkLine(memory, 'eager') !== undefined)

    expect(response.body).toBe('true')
  })

  test("a fork's discard() drops its success line and keeps the request's", async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup', ({ log }) => {
        void log.fork('quiet', child => {
          child.discard()
        })
        return 'ok'
      })

    await send(app, '/signup')
    await waitFor(() => parentLine(memory, '/signup') !== undefined)
    await sleep(20)

    expect(forkRecords(memory, 'quiet')).toHaveLength(0)
    expect(parentLine(memory, '/signup')?.status).toBe(200)
  })

  test("the request's discard() keeps the fork's line", async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/signup', ({ log }) => {
        log.discard()
        void log.fork('loud', async () => {
          await sleep(1)
        })
        return 'ok'
      })
      .get('/control', () => 'ok')

    await send(app, '/signup')
    await waitFor(() => forkLine(memory, 'loud') !== undefined)
    await send(app, '/control')
    await waitFor(() => parentLine(memory, '/control') !== undefined)

    expect(forkLine(memory, 'loud')?.status).toBe(200)
    expect(parentLine(memory, '/signup')).toBeUndefined()
  })

  test('a fork from an excluded route still writes its line', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory, { logFilter: { exclude: ['/health'] } })))
      .get('/health', ({ log }) => {
        void log.fork('probe', () => {})
        return 'ok'
      })

    await send(app, '/health')
    await waitFor(() => forkLine(memory, 'probe') !== undefined)
    await sleep(20)

    expect(memory.filter(record => record.path === '/health')).toHaveLength(0)
    expect(forkRecords(memory, 'probe')).toHaveLength(1)
  })

  test('fork validates its arguments at once', async () => {
    const memory = createMemoryTransport()
    const plugin = logixlysia(config(memory))

    await plugin.runJob('check', log => {
      expect(() => log.fork('', () => {})).toThrow(TypeError)
      expect(() => log.fork('x', 'not a function' as never)).toThrow(TypeError)
    })

    expect(forkRecords(memory, 'x')).toHaveLength(0)
  })

  test('a fork from a job links to the job', async () => {
    const memory = createMemoryTransport()
    const plugin = logixlysia(config(memory))

    await plugin.runJob('nightly', async log => {
      await log.fork('step', () => {})
    })

    expect(forkLine(memory, 'step')?.context.parentRequest).toEqual({
      method: 'JOB',
      path: '/nightly'
    })
  })

  test('a fork on the hook path links to its request', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia({ aot: false })
      .use(logixlysia(config(memory)))
      .get('/users/:id', ({ log }) => {
        void log.fork('send-email', () => {})
        return 'ok'
      })

    await send(app, '/users/42?x=1')
    await waitFor(() => forkLine(memory, 'send-email') !== undefined)

    const line = forkLine(memory, 'send-email')
    expect(line?.context.parentRequest).toEqual({
      method: 'GET',
      path: '/users/42'
    })
    expect(line?.context).not.toHaveProperty('parentRequestId')
  })

  test("autoRedact masks the parent's path on the fork's line", async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory, { autoRedact: true })))
      .get('/users/:email', ({ log }) => {
        void log.fork('notify', () => {})
        return 'ok'
      })

    await send(app, '/users/ada@x.io')
    await waitFor(() => forkLine(memory, 'notify') !== undefined)

    const line = forkLine(memory, 'notify')
    expect(line).toBeDefined()
    expect(JSON.stringify(line)).not.toContain('ada@x.io')
  })
})

const rejectWith = (reason: unknown): Promise<never> => Promise.reject(reason)

const failDown = (): never => {
  throw new Error('down')
}

describe('useLogger().fork() outside a request', () => {
  test('runs fn and resolves', async () => {
    let called = false

    const result = await useLogger().fork('outside', log => {
      called = true
      log.info('nothing')
    })

    expect(result).toBeUndefined()
    expect(called).toBe(true)
  })

  test('reports a thrown error by its name only, without message or stack', async () => {
    const { restore, spies } = spyConsole(['error', 'warn'])
    setSystemTime(new Date(Date.now() + 6000))
    try {
      const result = await useLogger().fork('send-email', () => {
        throw new TypeError('no account for ada@x.io')
      })

      expect(result).toBeUndefined()
      expect(spies.error).toHaveBeenCalledTimes(1)
      const printed = (spies.error.mock.calls[0] ?? []).map(String).join(' ')
      expect(printed).toContain('log.fork() outside a request failed')
      expect(printed).toContain("'send-email' threw TypeError")
      expect(printed).not.toContain('ada@x.io')
      expect(printed).not.toContain('fork.test.ts')
    } finally {
      setSystemTime()
      restore()
    }
  })

  test('reports a rejected non-Error by its type', async () => {
    const { restore, spies } = spyConsole(['error', 'warn'])
    setSystemTime(new Date(Date.now() + 12_000))
    try {
      await useLogger().fork('sync', () => rejectWith('token=abc123 expired'))

      expect(spies.error).toHaveBeenCalledTimes(1)
      const printed = (spies.error.mock.calls[0] ?? []).map(String).join(' ')
      expect(printed).toContain("'sync' threw string")
      expect(printed).not.toContain('abc123')
    } finally {
      setSystemTime()
      restore()
    }
  })

  test('prints at most one failure every five seconds', async () => {
    const { restore, spies } = spyConsole(['error', 'warn'])
    setSystemTime(new Date(Date.now() + 18_000))
    try {
      await Promise.all([
        useLogger().fork('retry', failDown),
        useLogger().fork('retry', failDown),
        useLogger().fork('retry', failDown)
      ])

      expect(spies.error).toHaveBeenCalledTimes(1)
    } finally {
      setSystemTime()
      restore()
    }
  })
})
