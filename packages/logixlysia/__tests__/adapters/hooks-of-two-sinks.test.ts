import { afterEach, beforeEach, expect, test } from 'bun:test'
import path from 'node:path'
import { withRedaction } from '../../src/desertant'
import type { NeuralRedactorSource } from '../../src/desertant'
import { createHttpTransport } from '../../src/http'
import { createLogger, flushLogixlysia } from '../../src/index'
import type { Logger, Options, Transport } from '../../src/index'
import { createSentryTransport } from '../../src/sentry'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'
import { createTempDir, removeTempDir } from '../_helpers/tmp'
import { holdFetch, stubFetch } from './helpers'
import type { FetchStub } from './helpers'

const request = new Request('http://localhost/')

let vendor: FetchStub
let console: ReturnType<typeof spyConsole>
let dir = ''

beforeEach(async () => {
  vendor = stubFetch([{ status: 400 }])
  console = spyConsole(['error'])
  dir = await createTempDir()
})

afterEach(async () => {
  vendor.restore()
  console.restore()
  await removeTempDir(dir)
})

const adapter = (
  options: Parameters<typeof createHttpTransport>[0]['options']
): Transport =>
  createHttpTransport({
    body: () => '',
    headers: {},
    name: 'Test',
    options: { onError: () => {}, retries: 0, ...options },
    url: 'https://ingest.example/v1'
  })

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

test('config.onError hears of a lost alert of onDropped, also when its own line started the batch', async () => {
  const heard: string[] = []
  const logger: Logger = createLogger({
    config: {
      onError: ({ error }) => {
        heard.push(messageOf(error))
        if (heard.length === 1) {
          logger.info(request, 'from config.onError')
        }
      },
      transports: [
        {
          log: (_level, message) => {
            if (message === 'first' || message === 'alert') {
              throw new Error(`lost ${message}`)
            }
          }
        },
        adapter({
          flushIntervalMs: 5,
          onDropped: () => logger.error(request, 'alert')
        })
      ],
      useTransportsOnly: true
    }
  })
  logger.info(request, 'first')
  logger.info(request, 'second')
  await sleep(40)

  expect(heard).toEqual(['lost first', 'lost alert'])
  expect(console.spies.error).not.toHaveBeenCalled()
})

test('an onDropped hears of a line of another onDropped, also when its own line started the other batch', async () => {
  const lost: Record<string, number[]> = { first: [], second: [] }
  const alertOnce = (name: string): Transport =>
    adapter({
      flushIntervalMs: name === 'first' ? 1 : 20,
      onDropped: ({ count }) => {
        lost[name].push(count)
        if (lost[name].length === 1) {
          logger.error(request, `from ${name}`)
        }
      }
    })
  const first = alertOnce('first')
  const second = alertOnce('second')
  const logger: Logger = createLogger({
    config: {
      onError: () => {},
      transports: [first, second],
      useTransportsOnly: true
    }
  })
  first.log('INFO', 'the request')
  await sleep(10)
  logger.info(request, 'another request')
  await sleep(80)

  // The second adapter lost the line of the first hook and that request.
  expect(lost.second).toEqual([2])
  // The first lost each request, and the line the second hook logged.
  expect(lost.first).toEqual([1, 1, 1])
})

test('config.onError hears of a full batch, also when its own line filled it', async () => {
  const heard: string[] = []
  const logger: Logger = createLogger({
    config: {
      onError: ({ error }) => {
        heard.push(messageOf(error))
        if (heard.length === 1) {
          logger.info(request, 'from config.onError')
        }
      },
      transports: [
        adapter({ maxBatchSize: 3 }),
        {
          log: (_level, message) => {
            if (message === 'second') {
              throw new Error('lost second')
            }
          }
        }
      ],
      useTransportsOnly: true
    }
  })
  logger.info(request, 'first')
  logger.info(request, 'second')
  await sleep(20)

  expect(heard).toEqual(['lost second', expect.stringContaining('HTTP 400')])
})

const BATCH = 5
const REFUSED = { status: 400 }
/** Each sends one entry in a request, so one log() waits for a batch of them. */
const ONE_BY_ONE = {
  'an adapter': {
    answers: [REFUSED],
    create: () => adapter({ maxBatchSize: BATCH, maxEntriesPerRequest: 1 })
  },
  // Sentry takes the logs, which go out first, and refuses each event.
  'Sentry Issues': {
    answers: [{ status: 200 }, REFUSED],
    create: () =>
      createSentryTransport({
        dsn: 'https://key@o1.ingest.sentry.io/1',
        issues: true,
        maxBatchSize: BATCH,
        onError: () => {},
        retries: 0
      })
  }
}

const FILLED_BY = Object.entries(ONE_BY_ONE).flatMap(([name, sink]) => [
  { ...sink, appLines: BATCH - 1, last: 'a line of the app', name },
  { ...sink, appLines: BATCH - 2, last: 'another of its own', name }
])

test.each(FILLED_BY)(
  'config.onError hears of the lines that $name loses one by one, also when its own line is the first and $last is the last',
  async ({ answers, appLines, create }) => {
    vendor.restore()
    vendor = stubFetch(answers)
    const heard: string[] = []
    const logFailure = (message: string): void => {
      const error = new Error(message)
      logger.log('ERROR', request, { error, message }, { beforeTime: 0n })
    }
    const logger: Logger = createLogger({
      config: {
        onError: async ({ error }) => {
          heard.push(messageOf(error))
          if (heard.length === 1) {
            logFailure('from config.onError')
            await sleep(5)
            logFailure('from config.onError, later')
          }
        },
        transports: [
          { ...create(), minLevel: 'ERROR' },
          {
            log: (_level, message) => {
              if (message === 'first') {
                throw new Error('lost first')
              }
            }
          }
        ],
        useTransportsOnly: true
      }
    })
    logger.info(request, 'first')
    for (let line = 1; line <= appLines; line += 1) {
      logFailure(`request ${line}`)
    }
    await sleep(30)

    expect(vendor.calls.length).toBeGreaterThanOrEqual(BATCH)
    expect(heard).toEqual(['lost first', expect.stringContaining('HTTP 400')])
  }
)

test('the onError of withRedaction hears of a full batch, also when its own line filled it', async () => {
  const heard: string[] = []
  let isDown = true
  const inner = adapter({ maxBatchSize: 2 })
  const transport = withRedaction(
    {
      log: (...args) => {
        if (isDown) {
          isDown = false
          throw new Error('down')
        }
        return inner.log(...args)
      }
    },
    {
      redaction: (text: string) => ({ redactedText: text })
    } as unknown as NeuralRedactorSource,
    {
      onError: error => {
        heard.push(messageOf(error))
        if (heard.length === 1) {
          transport.log('INFO', 'from onError')
        }
      }
    }
  )
  transport.log('INFO', 'first')
  transport.log('INFO', 'second')
  await sleep(20)

  expect(heard).toEqual(['down', expect.stringContaining('HTTP 400')])
})

test('an onDropped hears of an alert about a lost file line, also when its own line started the write', async () => {
  // A file is no folder, so the log file cannot be opened.
  await Bun.write(path.join(dir, 'file'), '')
  let lost = 0
  let failures = 0
  const closed = adapter({
    onDropped: () => {
      lost += 1
      if (lost === 1) {
        logger.error(request, 'from onDropped')
      }
    }
  })
  const options: Options = {
    config: {
      disableInternalLogger: true,
      logFilePath: path.join(dir, 'file', 'app.log'),
      onError: () => {
        failures += 1
        // The first is about the line of onDropped, the second about the request.
        if (failures === 2) {
          logger.error(request, 'from config.onError')
        }
      },
      transports: [closed]
    }
  }
  const logger: Logger = createLogger(options)
  await closed.close?.()
  logger.info(request, 'the request')
  await flushLogixlysia(options)
  await flushLogixlysia(options)

  expect(failures).toBe(2)
  expect(lost).toBe(2)
})

/** Who logs the line on the wire, the one that waits, and the one a full queue drops. */
const DROPS = [
  {
    dropped: 'a line of the app',
    from: ['the hook', 'the app', 'the app'],
    heard: ['lost first', 'lost the count']
  },
  {
    dropped: 'its own line',
    from: ['the app', 'the app', 'the hook'],
    heard: ['lost first']
  }
]

test.each(DROPS)(
  'config.onError hears $heard when the onError of an adapter logs that it dropped $dropped',
  async ({ from, heard: expected }) => {
    vendor.restore()
    const held = holdFetch()
    try {
      const heard: string[] = []
      const queue = adapter({
        maxBatchSize: 1,
        maxPendingBatches: 1,
        // Not to this adapter, which would report the loss of that line too.
        onError: () => logger.debug(request, 'the count')
      })
      const logger: Logger = createLogger({
        config: {
          onError: ({ error }) => {
            heard.push(messageOf(error))
            if (heard.length === 1) {
              logger.info(request, 'from config.onError')
            }
          },
          transports: [
            { ...queue, minLevel: 'INFO' },
            {
              log: (_level, message) => {
                if (message === 'first' || message === 'the count') {
                  throw new Error(`lost ${message}`)
                }
              }
            }
          ],
          useTransportsOnly: true
        }
      })
      for (const who of from) {
        if (who === 'the hook') {
          logger.debug(request, 'first')
        } else {
          logger.info(request, 'a request')
        }
      }
      await sleep(5)
      held.requests[0]?.respond(new Response('{}'))
      await sleep(5)
      held.requests[1]?.respond(new Response('{}'))

      expect(heard).toEqual(expected)
    } finally {
      held.restore()
    }
  }
)

type Later = (log: () => void) => void
const WHENS: Record<string, Later> = {
  'after an await': async log => {
    await Promise.resolve()
    log()
  },
  'at once': log => log(),
  'from a timer': log => {
    setTimeout(log, 1)
  }
}
/** Three adapters and a config.onError get to 162 calls, and then stop. */
const ENOUGH = 300

const CROWDS = Object.keys(WHENS).flatMap(when =>
  [1, 3, 20].flatMap(maxBatchSize =>
    [2, 3].flatMap(adapters => [
      { adapters, maxBatchSize, others: 'a config.onError', when },
      { adapters, maxBatchSize, others: 'no other hook', when }
    ])
  )
)

test.each(CROWDS)(
  '$adapters onDropped hooks and $others do not feed each other when each logs $when, batches of $maxBatchSize',
  async ({ adapters, maxBatchSize, others, when }) => {
    let calls = 0
    const say = (): void => {
      calls += 1
      if (calls < ENOUGH) {
        WHENS[when](() => logger.error(request, 'lost'))
      }
    }
    const logger: Logger = createLogger({
      config: {
        onError: others === 'a config.onError' ? say : () => {},
        transports: Array.from({ length: adapters }, () =>
          adapter({ flushIntervalMs: 1, maxBatchSize, onDropped: () => say() })
        ),
        useTransportsOnly: true
      }
    })
    logger.info(request, 'the request')
    await sleep(150)

    expect(calls).toBeGreaterThanOrEqual(adapters)
    expect(calls).toBeLessThan(ENOUGH)
  }
)
