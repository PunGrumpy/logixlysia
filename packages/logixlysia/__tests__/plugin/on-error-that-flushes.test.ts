import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/http'
import { createLogger, flushLogixlysia } from '../../src/index'
import type { Logger, Options, Transport } from '../../src/index'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'
import { holdFetch, stubFetch } from '../adapters/helpers'
import type { FetchStub } from '../adapters/helpers'

const ENOUGH = 50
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

const adapter = (): Transport =>
  createHttpTransport({
    body: () => '',
    headers: {},
    name: 'Test',
    options: { onError: () => {}, retries: 0 },
    url: 'https://ingest.example/v1'
  })

test('an onError that logs is called once for each line of the app when the app flushes after each request', async () => {
  let calls = 0
  const options: Options = {
    config: {
      onError: () => {
        calls += 1
        logger.info(request, 'from config.onError')
      },
      transports: [adapter()],
      useTransportsOnly: true
    }
  }
  const logger: Logger = createLogger(options)
  const callsAfterFlush = async (): Promise<number> => {
    await flushLogixlysia(options)
    return calls
  }

  logger.info(request, 'the request')
  expect(await callsAfterFlush()).toBe(1)
  expect(await callsAfterFlush()).toBe(1)
  logger.info(request, 'another request')
  expect(await callsAfterFlush()).toBe(2)
  // Now the line of the hook waits with one of the app.
  logger.info(request, 'one more request')
  expect(await callsAfterFlush()).toBe(3)
})

const FAILING: Record<string, () => Transport> = {
  'an adapter': adapter,
  'a transport of its own': () => ({
    flush: async () => await Promise.reject(new Error('down')),
    log: () => {}
  })
}

test.each(Object.entries(FAILING))(
  'an onError that logs and flushes is called once when the flush of %s fails',
  async (_name, create) => {
    let calls = 0
    const options: Options = {
      config: {
        onError: async () => {
          calls += 1
          if (calls < ENOUGH) {
            logger.info(request, 'from config.onError')
            await flushLogixlysia(options)
          }
        },
        transports: [create()],
        useTransportsOnly: true
      }
    }
    const logger: Logger = createLogger(options)
    logger.info(request, 'the request')
    await flushLogixlysia(options)
    await sleep(20)

    expect(calls).toBe(1)
    expect(console.spies.error).toHaveBeenCalledTimes(1)
  }
)

test('config.onError does not hear of its own line when a close gives it up at its deadline', async () => {
  vendor.restore()
  const held = holdFetch()
  try {
    const heard: string[] = []
    const options: Options = {
      config: {
        onError: ({ error, sink }) => {
          heard.push(sink)
          if (heard.length === 1) {
            logger.info(request, 'from config.onError')
          }
          expect(error).toBeInstanceOf(Error)
        },
        transports: [
          { ...adapter(), minLevel: 'INFO' },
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
    }
    const logger: Logger = createLogger(options)
    logger.debug(request, 'first')
    await flushLogixlysia(options, { close: true, timeoutMs: 10 })
    await sleep(5)

    expect(heard).toEqual(['transport', 'shutdown'])
  } finally {
    held.restore()
  }
})
