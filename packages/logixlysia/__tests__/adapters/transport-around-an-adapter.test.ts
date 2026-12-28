import { afterEach, beforeEach, expect, test } from 'bun:test'
import { withRedaction } from '../../src/desertant'
import type { NeuralRedactorSource } from '../../src/desertant'
import { createHttpTransport } from '../../src/http'
import { createLogger } from '../../src/index'
import type { Logger, Transport } from '../../src/index'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'
import { stubFetch } from './helpers'
import type { FetchStub } from './helpers'

const ENOUGH = 200
const HTTP_400 = '[logixlysia] Test transport: HTTP 400'
const request = new Request('http://localhost/')

let vendor: FetchStub
let console: ReturnType<typeof spyConsole>

beforeEach(() => {
  vendor = stubFetch([{ status: 400 }])
  console = spyConsole(['error'])
})

afterEach(() => {
  vendor.restore()
  console.restore()
})

const adapter = (
  maxBatchSize: number,
  body: () => string = () => ''
): Transport =>
  createHttpTransport({
    body,
    headers: {},
    name: 'Test',
    options: { maxBatchSize, onError: () => {}, retries: 0 },
    url: 'https://ingest.example/v1'
  })

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Throws an error of its own for one line. */
const losing = (lost: string): Transport => ({
  log: (_level, message) => {
    if (message === lost) {
      throw new Error(`lost ${lost}`)
    }
  }
})

/** Circuit breakers: once `inner` failed, each line fails with that same error. */
const BREAKERS: Record<string, (inner: Transport) => Transport> = {
  'rejects with': inner => {
    let opened: { error: unknown } | undefined
    return {
      log: async (...args) => {
        if (opened) {
          throw opened.error
        }
        try {
          await inner.log(...args)
        } catch (error) {
          opened = { error }
          throw error
        }
      }
    }
  },
  throws: inner => {
    let opened: { error: unknown } | undefined
    const send = async (...args: Parameters<Transport['log']>) => {
      try {
        await inner.log(...args)
      } catch (error) {
        opened = { error }
        throw error
      }
    }
    return {
      log: (...args) => {
        if (opened) {
          throw opened.error
        }
        return send(...args)
      }
    }
  }
}

test.each(Object.entries(BREAKERS))(
  'an onError that logs is called once when a transport %s the error of an earlier line again',
  async (_how, breaker) => {
    let calls = 0
    const logger: Logger = createLogger({
      config: {
        onError: () => {
          calls += 1
          if (calls < ENOUGH) {
            logger.info(request, 'from config.onError')
          }
        },
        transports: [breaker(adapter(1))],
        useTransportsOnly: true
      }
    })
    logger.info(request, 'the request')
    await sleep(20)

    expect(calls).toBe(1)
  }
)

test.each(Object.entries(BREAKERS))(
  'config.onError hears of each line of the app when a transport %s the error that a line of the hook got',
  async (_how, breaker) => {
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
          losing('first'),
          { ...breaker(adapter(1)), minLevel: 'INFO' }
        ],
        useTransportsOnly: true
      }
    })
    logger.debug(request, 'first')
    await sleep(5)
    logger.info(request, 'second')
    logger.info(request, 'third')
    await sleep(5)

    expect(heard).toEqual(['lost first', HTTP_400, HTTP_400])
  }
)

test('the onError of withRedaction that logs is called once when a transport throws the error of an earlier line again', async () => {
  let calls = 0
  const transport = withRedaction(
    BREAKERS.throws(adapter(1)),
    {
      redaction: (text: string) => ({ redactedText: text })
    } as unknown as NeuralRedactorSource,
    {
      onError: () => {
        calls += 1
        if (calls < ENOUGH) {
          transport.log('INFO', 'from onError')
        }
      }
    }
  )
  transport.log('INFO', 'the request')
  await sleep(20)

  expect(calls).toBe(1)
})

test('an onError that logs is called once when a transport hands each line to its adapter from a timer of the app', async () => {
  const inner = adapter(1)
  const jobs: (() => Promise<void>)[] = []
  const timer = setInterval(() => jobs.shift()?.(), 1)
  let calls = 0
  const logger: Logger = createLogger({
    config: {
      onError: () => {
        calls += 1
        logger.info(request, 'from config.onError')
      },
      transports: [
        {
          log: async (...args) => {
            const { promise, reject, resolve }: PromiseWithResolvers<void> =
              Promise.withResolvers()
            jobs.push(async () => {
              try {
                await inner.log(...args)
                resolve()
              } catch (error) {
                reject(error)
              }
            })
            await promise
          }
        }
      ],
      useTransportsOnly: true
    }
  })
  logger.info(request, 'the request')
  await sleep(50)
  clearInterval(timer)

  expect(calls).toBe(1)
})

const fail = (reason: unknown): never => {
  throw reason
}

/** Each fails when it sends its third line, and names the error it fails with. */
const LOSING_A_BATCH: Record<string, () => Transport> = {
  'no body': () => adapter(3, () => fail('no body')),
  'the shipper failed': () => {
    const inner = adapter(3)
    return {
      log: async (...args) => {
        try {
          await inner.log(...args)
        } catch (cause) {
          throw new Error('the shipper failed', { cause })
        }
      }
    }
  }
}

/** Two lines of the app wait in `transport` when the line of the hook joins them. */
const heardFrom = async (transport: Transport): Promise<string[]> => {
  const heard: string[] = []
  const logger: Logger = createLogger({
    config: {
      onError: ({ error }) => {
        heard.push(messageOf(error))
        if (heard.length === 1) {
          logger.error(request, 'from config.onError')
        }
      },
      transports: [transport, losing('second')],
      useTransportsOnly: true
    }
  })
  logger.info(request, 'first')
  logger.info(request, 'second')
  await sleep(20)
  return heard
}

test.each(Object.entries(LOSING_A_BATCH))(
  'config.onError hears "%s" of a batch that its own line filled',
  async (failure, create) => {
    expect(await heardFrom(create())).toEqual(['lost second', failure])
    expect(console.spies.error).not.toHaveBeenCalled()
  }
)

test('config.onError hears of a lost batch when the transport had already failed for the line of the hook that filled it', async () => {
  const alerts = losing('from config.onError')
  const all = adapter(3)
  const both: Transport = {
    log: async (...args) => {
      const sent = all.log(...args)
      alerts.log(...args)
      await sent
    }
  }

  expect(await heardFrom(both)).toEqual(['lost second', HTTP_400])
  expect(console.spies.error).toHaveBeenCalledTimes(1)
})
