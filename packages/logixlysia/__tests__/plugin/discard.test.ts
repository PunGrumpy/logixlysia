import { describe, expect, test } from 'bun:test'
import { Elysia, status } from 'elysia'
import { logixlysia, useLogger } from '../../src'
import { HttpError } from '../../src/interfaces'
import type { Options, RequestScopedLogger } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryRecord, MemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'
import { isElysia2 } from '../_helpers/elysia'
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

const send = async (app: Handles, path: string): Promise<Response> => {
  const response = await app.handle(new Request(`http://localhost${path}`))
  await response.text()
  return response
}

const recordsFor = (
  memory: MemoryTransport,
  path: string
): readonly MemoryRecord[] => memory.filter(record => record.path === path)

/**
 * Sends the control request and waits for its line. On the hook path an
 * earlier request's error line can land after the control's, so it also
 * waits a little before a test asserts that a line is missing.
 */
const settle = async (
  memory: MemoryTransport,
  app: Handles,
  controlPath: string
): Promise<MemoryRecord> => {
  await send(app, controlPath)
  const control = await memory.waitFor(
    record => record.path === controlPath && record.status === 200
  )
  await sleep(30)
  return control
}

describe('log.discard() on the wrap path', () => {
  test('discard() in the handler writes no final line', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/quiet', ({ log }) => {
        log.discard()
        return 'ok'
      })
      .get('/control', () => 'ok')

    await send(app, '/quiet')
    const control = await settle(memory, app, '/control')

    expect(recordsFor(memory, '/quiet')).toHaveLength(0)
    expect(control.level).toBe('INFO')
    expect(recordsFor(memory, '/control')).toHaveLength(1)
  })

  test('lines the handler wrote before discard() are kept', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/quiet', ({ log }) => {
        log.info('kept')
        log.discard()
        return 'ok'
      })
      .get('/control', () => 'ok')

    await send(app, '/quiet')
    await settle(memory, app, '/control')

    const lines = recordsFor(memory, '/quiet')
    expect(lines).toHaveLength(1)
    expect(lines[0]?.message).toBe('kept')
  })

  test('discard() after an await still drops the line', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/quiet', async ({ log }) => {
        await sleep(5)
        log.discard()
        return 'ok'
      })
      .get('/control', () => 'ok')

    await send(app, '/quiet')
    await settle(memory, app, '/control')

    expect(recordsFor(memory, '/quiet')).toHaveLength(0)
  })

  test('discard() then throw keeps the error line', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/boom', ({ log }) => {
        log.discard()
        throw new Error('boom')
      })

    await send(app, '/boom')
    const line = await memory.waitFor(record => record.path === '/boom')

    expect(line.level).toBe('ERROR')
    expect(line.status).toBe(500)
    expect(line.error?.message).toBe('boom')
    expect(recordsFor(memory, '/boom')).toHaveLength(1)
  })

  test('discard() keeps a line whose status is 400 or above', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/set-status', ({ log, set }) => {
        log.discard()
        set.status = 500
        return 'x'
      })
      .get('/busy', ({ log }) => {
        log.discard()
        return status(503, 'busy')
      })
      .get('/missing', ({ log }) => {
        log.discard()
        throw new HttpError(404, 'missing')
      })

    await send(app, '/set-status')
    await send(app, '/busy')
    await send(app, '/missing')

    const setStatus = await memory.waitFor(
      record => record.path === '/set-status'
    )
    const busy = await memory.waitFor(record => record.path === '/busy')
    const missing = await memory.waitFor(record => record.path === '/missing')

    expect(setStatus.level).toBe('ERROR')
    expect(setStatus.status).toBe(500)
    expect(busy.status).toBe(503)
    expect(missing.level).toBe('WARNING')
    expect(missing.status).toBe(404)
  })

  test("discard() drops a redirect's line", async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/go', ({ log }) => {
        log.discard()
        return status(302, 'go')
      })
      .get('/control', () => 'ok')

    await send(app, '/go')
    await settle(memory, app, '/control')

    expect(recordsFor(memory, '/go')).toHaveLength(0)
  })

  test('discard() in a generator handler drops the line', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/stream', async function* stream({ log }) {
        yield 'a'
        log.discard()
        yield 'b'
      })
      .get('/control', () => 'ok')

    const response = await app.handle(new Request('http://localhost/stream'))
    expect(await response.text()).toBe('ab')
    await settle(memory, app, '/control')

    expect(recordsFor(memory, '/stream')).toHaveLength(0)
  })

  test('discard() from an afterHandle hook drops the line', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .guard(
        {
          afterHandle: ({ log }) => {
            log.discard()
          }
        },
        late => late.get('/late', () => 'ok')
      )
      .get('/control', () => 'ok')

    await send(app, '/late')
    await settle(memory, app, '/control')

    expect(recordsFor(memory, '/late')).toHaveLength(0)
  })

  test('useLogger().discard() drops the line', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory, { useAsyncLocalStorage: true })))
      .get('/quiet', async () => {
        await sleep(2)
        useLogger().discard()
        return 'ok'
      })
      .get('/control', () => 'ok')

    await send(app, '/quiet')
    await settle(memory, app, '/control')

    expect(recordsFor(memory, '/quiet')).toHaveLength(0)
  })

  test("discard() in one request leaves a concurrent request's line alone", async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logixlysia(config(memory)))
      .get('/quiet', async ({ log }) => {
        await sleep(5)
        log.discard()
        return 'ok'
      })
      .get('/control', async () => {
        await sleep(5)
        return 'ok'
      })

    await Promise.all([send(app, '/quiet'), send(app, '/control')])
    await memory.waitFor(record => record.path === '/control')

    expect(memory.records.map(record => record.path)).toEqual(['/control'])
  })

  test('discard() drops the console line too', async () => {
    const { restore, spies } = spyConsole()
    try {
      const app = new Elysia()
        .use(
          logixlysia({
            config: { disableFileLogging: true, disableInternalLogger: false }
          })
        )
        .get('/quiet', ({ log }) => {
          log.discard()
          return 'ok'
        })
        .get('/control', () => 'ok')

      const printed = (): string[] =>
        Object.values(spies).flatMap(spy =>
          spy.mock.calls.map(call => call.map(String).join(' '))
        )

      await send(app, '/quiet')
      await send(app, '/control')
      await waitFor(() => printed().some(line => line.includes('/control')))

      expect(printed().some(line => line.includes('/control'))).toBe(true)
      expect(printed().some(line => line.includes('/quiet'))).toBe(false)
    } finally {
      restore()
    }
  })
})

interface WithLog {
  log: RequestScopedLogger
}

const quiet = ({ log }: WithLog): string => {
  log.discard()
  return 'ok'
}

const later = async ({ log }: WithLog): Promise<string> => {
  await sleep(5)
  log.discard()
  return 'ok'
}

const boom = ({ log }: WithLog): never => {
  log.discard()
  throw new Error('boom')
}

const streamLate = async function* streamLate({
  log
}: WithLog): AsyncGenerator<string> {
  yield 'a'
  log.discard()
  yield 'b'
}

const discardLate = ({ log }: WithLog): void => {
  log.discard()
}

const hookLayouts: [string, string, (memory: MemoryTransport) => Handles][] = [
  [
    'aot: false',
    '',
    memory =>
      new Elysia({ aot: false })
        .use(logixlysia(config(memory)))
        .get('/quiet', quiet)
        .get('/later', later)
        .get('/boom', boom)
        .get('/stream', streamLate)
        .guard({ afterHandle: discardLate }, late =>
          late.get('/after', () => 'ok')
        )
        .get('/control', () => 'ok')
  ],
  [
    'group',
    '/g',
    memory =>
      new Elysia().group('/g', group =>
        group
          .use(logixlysia(config(memory)))
          .get('/quiet', quiet)
          .get('/later', later)
          .get('/boom', boom)
          .get('/stream', streamLate)
          .guard({ afterHandle: discardLate }, late =>
            late.get('/after', () => 'ok')
          )
          .get('/control', () => 'ok')
      )
  ],
  [
    'guard',
    '',
    memory =>
      new Elysia().guard({}, guarded =>
        guarded
          .use(logixlysia(config(memory)))
          .get('/quiet', quiet)
          .get('/later', later)
          .get('/boom', boom)
          .get('/stream', streamLate)
          .guard({ afterHandle: discardLate }, late =>
            late.get('/after', () => 'ok')
          )
          .get('/control', () => 'ok')
      )
  ],
  [
    'sibling module',
    '',
    memory =>
      new Elysia()
        .use(new Elysia().use(logixlysia(config(memory))).get('/u', () => 'u'))
        .use(
          new Elysia()
            .use(logixlysia(config(memory)))
            .get('/quiet', quiet)
            .get('/later', later)
            .get('/boom', boom)
            .get('/stream', streamLate)
            .guard({ afterHandle: discardLate }, late =>
              late.get('/after', () => 'ok')
            )
            .get('/control', () => 'ok')
        )
  ]
]

describe('log.discard() on the hook path', () => {
  test.each(hookLayouts)(
    'discard() in the handler writes no final line (%s)',
    async (_name, prefix, build) => {
      const memory = createMemoryTransport()
      const app = build(memory)

      await send(app, `${prefix}/quiet`)
      await settle(memory, app, `${prefix}/control`)

      expect(recordsFor(memory, `${prefix}/quiet`)).toHaveLength(0)
    }
  )

  test.each(hookLayouts)(
    'discard() after an await writes no final line (%s)',
    async (_name, prefix, build) => {
      const memory = createMemoryTransport()
      const app = build(memory)

      await send(app, `${prefix}/later`)
      await settle(memory, app, `${prefix}/control`)

      expect(recordsFor(memory, `${prefix}/later`)).toHaveLength(0)
    }
  )

  test.each(hookLayouts)(
    'discard() then throw keeps the error line (%s)',
    async (_name, prefix, build) => {
      const memory = createMemoryTransport()
      const app = build(memory)

      await send(app, `${prefix}/boom`)
      const line = await memory.waitFor(
        record => record.path === `${prefix}/boom`
      )
      await settle(memory, app, `${prefix}/control`)

      expect(line.level).toBe('ERROR')
      expect(line.status).toBe(500)
      expect(recordsFor(memory, `${prefix}/boom`)).toHaveLength(1)
    }
  )
})

// On Elysia 2 a late discard() still drops the line under `aot: false`,
// group() and guard(), as it does on the wrap path. Only a sibling module
// keeps the hook path's limit there.
const lateLayouts = isElysia2
  ? hookLayouts.filter(([name]) => name === 'sibling module')
  : hookLayouts

describe('log.discard() called too late on the hook path', () => {
  test.each(lateLayouts)(
    'discard() in a generator body keeps the line (%s)',
    async (_name, prefix, build) => {
      const memory = createMemoryTransport()
      const app = build(memory)

      await send(app, `${prefix}/stream`)
      await settle(memory, app, `${prefix}/control`)

      expect(recordsFor(memory, `${prefix}/stream`)).toHaveLength(1)
    }
  )

  test.each(lateLayouts)(
    'discard() from an afterHandle hook keeps the line (%s)',
    async (_name, prefix, build) => {
      const memory = createMemoryTransport()
      const app = build(memory)

      await send(app, `${prefix}/after`)
      await settle(memory, app, `${prefix}/control`)

      expect(recordsFor(memory, `${prefix}/after`)).toHaveLength(1)
    }
  )
})

const forwarding = (discardIn: 'receiver' | 'sender') => {
  const receiverMemory = createMemoryTransport()
  const senderMemory = createMemoryTransport()
  const receiver = new Elysia()
    .use(logixlysia(config(receiverMemory)))
    .get('/fwd', ({ log }) => {
      if (discardIn === 'receiver') {
        log.discard()
      }
      return 'ok'
    })
    .get('/control', () => 'ok')
  const sender = new Elysia()
    .use(logixlysia(config(senderMemory)))
    .get('/fwd', ({ log, request }) => {
      if (discardIn === 'sender') {
        log.discard()
      }
      return receiver.handle(request)
    })
    .get('/control', () => 'ok')
  return { receiver, receiverMemory, sender, senderMemory }
}

describe('log.discard() and a request forwarded to another app', () => {
  test("discard() in the receiving app keeps the sender's line", async () => {
    const { receiver, receiverMemory, sender, senderMemory } =
      forwarding('receiver')

    await send(sender, '/fwd')
    await settle(receiverMemory, receiver, '/control')
    await settle(senderMemory, sender, '/control')

    expect(recordsFor(receiverMemory, '/fwd')).toHaveLength(0)
    expect(recordsFor(senderMemory, '/fwd')).toHaveLength(1)
  })

  test("discard() in the sending app keeps the receiver's line", async () => {
    const { receiver, receiverMemory, sender, senderMemory } =
      forwarding('sender')

    await send(sender, '/fwd')
    await settle(receiverMemory, receiver, '/control')
    await settle(senderMemory, sender, '/control')

    expect(recordsFor(senderMemory, '/fwd')).toHaveLength(0)
    expect(recordsFor(receiverMemory, '/fwd')).toHaveLength(1)
  })
})

describe('log.discard() in a job', () => {
  test('discard() in a job writes no success line', async () => {
    const memory = createMemoryTransport()
    const plugin = logixlysia(config(memory))

    await plugin.runJob('quiet', log => {
      log.discard()
    })
    await plugin.runJob('control', () => 'done')
    await memory.waitFor(record => record.path?.endsWith('/control') === true)

    expect(memory.records).toHaveLength(1)
  })

  test('discard() in a job keeps the lines it wrote', async () => {
    const memory = createMemoryTransport()
    const plugin = logixlysia(config(memory))

    await plugin.runJob('worker', log => {
      log.info('did work')
      log.discard()
    })
    await plugin.runJob('control', () => 'done')
    await memory.waitFor(record => record.path?.endsWith('/control') === true)

    const lines = memory.filter(
      record => record.path?.endsWith('/worker') === true
    )
    expect(lines).toHaveLength(1)
    expect(lines[0]?.message).toBe('did work')
  })

  test('discard() in a job that throws keeps the error line', async () => {
    const memory = createMemoryTransport()
    const plugin = logixlysia(config(memory))

    const run = plugin.runJob('failing', log => {
      log.discard()
      throw new Error('job failed')
    })

    await expect(run).rejects.toThrow('job failed')
    const line = await memory.waitFor(
      record => record.path?.endsWith('/failing') === true
    )
    expect(line.level).toBe('ERROR')
    expect(line.status).toBe(500)
    expect(memory.records).toHaveLength(1)
  })

  test('a discarded job still returns its value', async () => {
    const memory = createMemoryTransport()
    const plugin = logixlysia(config(memory))

    const value = await plugin.runJob('value', log => {
      log.discard()
      return 42
    })

    expect(value).toBe(42)
  })
})

describe('log.discard() with sampling and outside a request', () => {
  test('tail sampling still replays the lines of a discarded request', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(
        logixlysia(
          config(memory, {
            sampling: { head: { INFO: 0 }, tail: { durationMs: 0 } }
          })
        )
      )
      .get('/quiet', ({ log }) => {
        log.info('buffered')
        log.discard()
        return 'ok'
      })

    await send(app, '/quiet')
    await memory.waitFor(record => record.message === 'buffered')
    await sleep(30)

    const lines = recordsFor(memory, '/quiet')
    expect(lines).toHaveLength(1)
    expect(lines[0]?.message).toBe('buffered')
  })

  test('useLogger().discard() outside a request does nothing', () => {
    expect(() => useLogger().discard()).not.toThrow()
  })
})
