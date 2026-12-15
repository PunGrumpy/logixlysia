import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { HttpError, logixlysia, useLogger } from '../../src'
import type { Options } from '../../src'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'

interface CapturedEvent {
  level: string
  message: string
  meta: {
    context?: Record<string, unknown>
    durationMs?: number
    request?: { method?: string; url?: string }
    status?: number
  }
}

const build = (config: NonNullable<Options['config']> = {}) => {
  const events: CapturedEvent[] = []
  const transport = mock(
    (level: string, message: string, meta?: CapturedEvent['meta']) => {
      events.push({ level, message, meta: meta ?? {} })
    }
  )
  const logs = logixlysia({
    config: {
      ...config,
      disableFileLogging: true,
      disableInternalLogger: true,
      transports: [{ log: transport }]
    }
  })
  return { events, logs }
}

const lineFor = (events: CapturedEvent[], pathEnd: string): CapturedEvent => {
  const line = events.find(event => event.meta.request?.url?.endsWith(pathEnd))
  if (!line) {
    throw new Error(`no line for ${pathEnd}`)
  }
  return line
}

describe('runJob', () => {
  test('returns the value and writes one JOB line with status and duration', async () => {
    const { events, logs } = build()

    const value = await logs.runJob('nightly-sync', () => 42)

    expect(value).toBe(42)
    expect(events).toHaveLength(1)
    const [line] = events
    expect(line?.level).toBe('INFO')
    expect(line?.meta.request?.method).toBe('JOB')
    expect(line?.meta.request?.url).toEndWith('/nightly-sync')
    expect(line?.meta.status).toBe(200)
    expect(typeof line?.meta.durationMs).toBe('number')
  })

  test('puts mergeContext on the final line', async () => {
    const { events, logs } = build()

    await logs.runJob('nightly-sync', log => {
      log.mergeContext({ rows: 3 })
    })

    expect(events[0]?.meta.context?.rows).toBe(3)
  })

  test('a log.info inside the job does not replace the final line', async () => {
    const { events, logs } = build()

    await logs.runJob('nightly-sync', log => {
      log.info('step')
    })

    expect(events.map(event => event.message)).toHaveLength(2)
    expect(events[0]?.message).toBe('step')
    expect(events[1]?.meta.status).toBe(200)
  })

  test('useLogger reaches the job after an await without useAsyncLocalStorage, and is a no-op afterwards', async () => {
    const { events, logs } = build()

    await logs.runJob('nightly-sync', async () => {
      await sleep(5)
      useLogger().mergeContext({ a: 1 })
    })
    const countAfterJob = events.length
    useLogger().info('x')

    expect(events[0]?.meta.context?.a).toBe(1)
    expect(events).toHaveLength(countAfterJob)
  })

  test('rethrows the same error after writing one ERROR line with status 500', async () => {
    const { events, logs } = build()
    const failure = new Error('db down')

    const outcome = await logs
      .runJob('nightly-sync', () => {
        throw failure
      })
      .catch((error: unknown) => error)

    expect(outcome).toBe(failure)
    expect(events).toHaveLength(1)
    expect(events[0]?.level).toBe('ERROR')
    expect(events[0]?.meta.status).toBe(500)
    expect(events[0]?.message).toContain('db down')
  })

  test('logs 500 for a thrown HttpError too', async () => {
    const { events, logs } = build()
    const failure = new HttpError(402, 'pay up')

    const outcome = await logs
      .runJob('nightly-sync', async () => {
        await sleep(1)
        throw failure
      })
      .catch((error: unknown) => error)

    expect(outcome).toBe(failure)
    expect(events).toHaveLength(1)
    expect(events[0]?.meta.status).toBe(500)
  })

  test('keeps a job in the head sample when a tail path matches', async () => {
    const { events, logs } = build({
      sampling: { head: { INFO: 0 }, tail: { paths: ['/nightly-sync'] } }
    })

    await logs.runJob('nightly-sync', () => 1)

    expect(events).toHaveLength(1)
  })

  test('drops a successful job under a tail status rule', async () => {
    const { events, logs } = build({
      sampling: { head: { INFO: 0 }, tail: { status: 500 } }
    })

    await logs.runJob('nightly-sync', () => 1)

    expect(events).toHaveLength(0)
  })

  test('keeps the error line and buffered lines of a failed job under a tail status rule', async () => {
    const { events, logs } = build({
      sampling: { head: { INFO: 0 }, tail: { status: 500 } }
    })

    await logs
      .runJob('nightly-sync', log => {
        log.info('about to fail')
        throw new Error('boom')
      })
      .catch(() => {})

    expect(events.map(event => event.level).toSorted()).toEqual([
      'ERROR',
      'INFO'
    ])
    expect(events.some(event => event.message === 'about to fail')).toBe(true)
  })

  test('hands the thrown error to a tail keep predicate', async () => {
    const failure = new Error('db down')
    const { events, logs } = build({
      sampling: {
        head: { ERROR: 0, INFO: 0 },
        tail: { keep: ({ error }) => error === failure }
      }
    })

    const caught = await logs
      .runJob('nightly-sync', log => {
        log.info('before the failure')
        throw failure
      })
      .catch((error: unknown) => error)

    expect(caught).toBe(failure)
    expect(events.map(event => event.level)).toEqual(['INFO', 'ERROR'])
    expect(events[0]?.message).toBe('before the failure')
  })

  test("replays a successful job's buffered lines when its success line is off", async () => {
    const { events, logs } = build({
      sampling: { head: { INFO: 0 }, tail: { keep: () => true } }
    })

    let writtenDuringJob = -1
    await logs.runJob(
      'nightly-sync',
      log => {
        log.info('checkpoint')
        writtenDuringJob = events.length
      },
      { successLine: false }
    )

    expect(writtenDuringJob).toBe(0)
    expect(events.map(event => event.message)).toEqual(['checkpoint'])
  })

  test('an accessLine filter does not hide a job line', async () => {
    const { events, logs } = build({
      logFilter: { accessLine: { include: ['/api/**'] } }
    })

    await logs.runJob('nightly-sync', () => 1)

    expect(events).toHaveLength(1)
  })

  test('applies enrichers and the request id', async () => {
    const { events, logs } = build({
      enrichers: [() => ({ tenant: 'acme' })],
      requestId: true
    })

    await logs.runJob('nightly-sync', () => 1)

    expect(events[0]?.meta.context?.tenant).toBe('acme')
    expect(typeof events[0]?.meta.context?.requestId).toBe('string')
  })

  test('keeps the contexts of concurrent jobs apart', async () => {
    const { events, logs } = build()

    await Promise.all([
      logs.runJob('job-a', async log => {
        log.mergeContext({ who: 'a' })
        await sleep(10)
        useLogger().mergeContext({ late: 'a' })
      }),
      logs.runJob('job-b', async () => {
        await sleep(2)
        useLogger().mergeContext({ who: 'b' })
      })
    ])

    expect(lineFor(events, '/job-a').meta.context).toEqual({
      late: 'a',
      who: 'a'
    })
    expect(lineFor(events, '/job-b').meta.context).toEqual({ who: 'b' })
  })

  test('rejects an empty or non-string name with a TypeError and never calls fn', async () => {
    const { events, logs } = build()
    const fn = mock(() => 1)

    await expect(logs.runJob('', fn)).rejects.toBeInstanceOf(TypeError)
    await expect(logs.runJob(7 as never, fn)).rejects.toBeInstanceOf(TypeError)

    expect(fn).not.toHaveBeenCalled()
    expect(events).toHaveLength(0)
  })

  test('successLine false writes no final line for a job that returns', async () => {
    const { events, logs } = build()

    const value = await logs.runJob('poll-queue', () => 42, {
      successLine: false
    })

    expect(value).toBe(42)
    expect(events).toHaveLength(0)
  })

  test('successLine false still writes the lines the job logs itself', async () => {
    const { events, logs } = build()

    await logs.runJob(
      'poll-queue',
      log => {
        log.info('step')
      },
      { successLine: false }
    )

    expect(events).toHaveLength(1)
    expect(events[0]?.message).toBe('step')
  })

  test('successLine false keeps the ERROR line of a job that throws', async () => {
    const { events, logs } = build()
    const failure = new Error('boom')

    const outcome = await logs
      .runJob(
        'poll-queue',
        () => {
          throw failure
        },
        { successLine: false }
      )
      .catch((error: unknown) => error)

    expect(outcome).toBe(failure)
    expect(events).toHaveLength(1)
    expect(events[0]?.level).toBe('ERROR')
    expect(events[0]?.meta.status).toBe(500)
  })

  test('successLine true writes the final line as the default does', async () => {
    const { events, logs } = build()

    await logs.runJob('poll-queue', () => 1, { successLine: true })

    expect(events).toHaveLength(1)
    expect(events[0]?.meta.status).toBe(200)
  })

  test('rejects a successLine that is not a boolean with a TypeError and never calls fn', async () => {
    const { events, logs } = build()
    const fn = mock(() => 1)

    const outcome = await logs
      .runJob('poll-queue', fn, { successLine: 'no' as unknown as boolean })
      .catch((error: unknown) => error)

    expect(outcome).toBeInstanceOf(TypeError)
    expect((outcome as TypeError).message).toContain('successLine')
    expect(fn).not.toHaveBeenCalled()
    expect(events).toHaveLength(0)
  })

  test('useLogger is a no-op again after a successLine false job returns', async () => {
    const { events, logs } = build()

    await logs.runJob(
      'poll-queue',
      async () => {
        await sleep(5)
        useLogger().mergeContext({ a: 1 })
      },
      { successLine: false }
    )
    useLogger().info('x')

    expect(events).toHaveLength(0)
  })

  test('calling runJob from a handler leaves the handler line and context alone', async () => {
    const { events, logs } = build()
    const app = new Elysia().use(logs).get('/outer', async ({ log }) => {
      log.mergeContext({ outer: true })
      await logs.runJob('inner', job => {
        job.mergeContext({ inner: true })
      })
      return 'ok'
    })

    await app.handle(new Request('http://localhost/outer'))

    const outer = lineFor(events, '/outer')
    expect(outer.meta.request?.method).toBe('GET')
    expect(outer.meta.context).toEqual({ outer: true })
    expect(lineFor(events, '/inner').meta.context).toEqual({ inner: true })
    expect(events).toHaveLength(2)
  })
})

const JOB_ORIGIN = 'http://logixlysia.local'

/** The console text, the console JSON line and the transport record of one job. */
const jobOutputs = async (
  name: string,
  config: NonNullable<Options['config']> = {}
): Promise<{ json: string; record: CapturedEvent; text: string }> => {
  const printed = async (consoleFormat: 'json' | 'text') => {
    const { restore, spies } = spyConsole(['log', 'info'])
    const events: CapturedEvent[] = []
    try {
      await logixlysia({
        config: {
          ...config,
          consoleFormat,
          disableFileLogging: true,
          transports: [
            {
              log: (level, message, meta) => {
                events.push({ level, message, meta: meta ?? {} })
              }
            }
          ],
          useColors: false
        }
      }).runJob(name, () => 1)
    } finally {
      restore()
    }
    const lines = [spies.log, spies.info].flatMap(spy =>
      spy.mock.calls.map(call => String(call[0]))
    )
    return { events, lines }
  }
  const text = await printed('text')
  const json = await printed('json')
  const [record] = text.events
  if (!record) {
    throw new Error(`no record for ${name}`)
  }
  return {
    json: json.lines.join('\n'),
    record,
    // The method column is padded to a fixed width.
    text: text.lines.join('\n').replace(/JOB +/u, 'JOB ')
  }
}

describe('a job name is written as given', () => {
  test.each([
    ['nightly sync', '/nightly sync'],
    ['../../etc', '/../../etc'],
    ['reports/%2e%2e/x', '/reports/%2e%2e/x'],
    ['a?b#c', '/a?b#c'],
    ['/already-rooted', '/already-rooted']
  ])('%p is logged as %p', async (name, path) => {
    const { json, record, text } = await jobOutputs(name)

    expect(text).toContain(`JOB ${path} 200`)
    expect(JSON.parse(json).request.url).toBe(`${JOB_ORIGIN}${path}`)
    expect(record.meta.request?.url).toBe(`${JOB_ORIGIN}${path}`)
  })

  test('a control character in the name is escaped, as in any logged path', async () => {
    const { record, text } = await jobOutputs('line\nbreak')

    expect(text).toContain(String.raw`JOB /line\nbreak 200`)
    expect(record.meta.request?.url).toBe(String.raw`${JOB_ORIGIN}/line\nbreak`)
  })

  test('with autoRedact on, the name is still written as given', async () => {
    const { json, record, text } = await jobOutputs('nightly sync', {
      autoRedact: true
    })

    expect(text).toContain('JOB /nightly sync 200')
    expect(JSON.parse(json).request.url).toBe(`${JOB_ORIGIN}/nightly sync`)
    expect(record.meta.request?.url).toBe(`${JOB_ORIGIN}/nightly sync`)
  })

  test('a tail sampling path matches the name as given', async () => {
    const { events, logs } = build({
      sampling: { head: { INFO: 0 }, tail: { paths: ['/nightly sync'] } }
    })

    await logs.runJob('nightly sync', () => 1)

    expect(events).toHaveLength(1)
  })
})
