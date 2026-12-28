import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, utimesSync } from 'node:fs'
import path from 'node:path'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Logger, Options, SinkErrorContext } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

type Hook = (logger: Logger, failure: SinkErrorContext) => unknown

const failed = new Request('http://localhost/sink-failed')
const hooks: Record<string, Hook> = {
  'after an await': async (logger, { sink }) => {
    await sleep(1)
    logger.error(failed, `${sink} failed`)
  },
  'at once': (logger, { sink }) => logger.error(failed, `${sink} failed`),
  'from a timer': (logger, { sink }) =>
    setTimeout(() => logger.error(failed, `${sink} failed`), 1)
}

const down = (): never => {
  throw new Error('down')
}
const sinks: Record<string, (dir: string) => Options['config']> = {
  'a log file that cannot be opened': dir => ({
    disableInternalLogger: true,
    logFilePath: path.join(dir, 'file', 'app.log')
  }),
  'a transport that rejects': () => ({
    transports: [{ log: async () => await Promise.reject(new Error('down')) }]
  }),
  'a transport that rejects later': () => ({
    transports: [
      {
        log: async () => {
          await sleep(1)
          down()
        }
      }
    ]
  }),
  'a transport that throws': () => ({ transports: [{ log: down }] })
}

const ENOUGH = 20

let dir = ''
let console: ReturnType<typeof spyConsole>

beforeEach(async () => {
  dir = await createTempDir()
  await Bun.write(path.join(dir, 'file'), '')
  console = spyConsole(['error'])
})

afterEach(async () => {
  console.restore()
  await removeTempDir(dir)
})

describe.each(Object.entries(sinks))('with %s', (_sink, configFor) => {
  test.each(Object.entries(hooks))(
    'an onError that logs %s is called once for each request',
    async (_when, hook) => {
      let calls = 0
      const memory = createMemoryTransport()
      const config = configFor(dir)
      const options: Options = {
        config: {
          ...config,
          onError: failure => {
            calls += 1
            return calls < ENOUGH ? hook(logger, failure) : undefined
          },
          showStartupMessage: false,
          transports: [...(config?.transports ?? []), memory],
          useTransportsOnly: config?.logFilePath === undefined
        }
      }
      const plugin = logixlysia(options)
      const { logger } = plugin.store
      const app = new Elysia().use(plugin).get('/', () => 'ok')

      const callsAfterRequest = async (): Promise<number> => {
        const answer = await app.handle(new Request('http://localhost/'))
        expect(answer.status).toBe(200)
        await sleep(20)
        await flushLogixlysia(options)
        await sleep(20)
        return calls
      }

      expect(await callsAfterRequest()).toBe(1)
      expect(await callsAfterRequest()).toBe(2)
      const paths = memory.records.map(({ path: logged }) => logged)
      expect(paths.toSorted()).toEqual([
        '/',
        '/',
        '/sink-failed',
        '/sink-failed'
      ])
    }
  )
})

const broken: typeof sinks = {
  ...sinks,
  // Each line is rotated away. Retention then takes a folder for the oldest
  // log, and fails to remove it as a file for every user, root included.
  'a log file with an old log that cannot be removed': directory => {
    const logFilePath = path.join(directory, 'app.log')
    const undeletable = `${logFilePath}.2020-01-01-00-00-00-000`
    mkdirSync(undeletable)
    utimesSync(undeletable, 0, 0)
    return { logFilePath, logRotation: { maxFiles: 1, maxSize: 1 } }
  }
}

test.each(Object.entries(broken))(
  'with %s, the lines of an onError that logs are named on stderr once in five seconds',
  async (_sink, configFor) => {
    const requests = 4
    let calls = 0
    const options: Options = {
      config: {
        ...configFor(dir),
        disableInternalLogger: true,
        onError: ({ sink }) => {
          calls += 1
          if (calls < ENOUGH) {
            logger.error(failed, `${sink} failed`)
          }
        },
        showStartupMessage: false
      }
    }
    const plugin = logixlysia(options)
    const { logger } = plugin.store
    const app = new Elysia().use(plugin).get('/', () => 'ok')
    const serve = async (left: number): Promise<void> => {
      await app.handle(new Request('http://localhost/'))
      // Once for the request, and once for the line its failure made the hook log.
      await flushLogixlysia(options)
      await sleep(5)
      await flushLogixlysia(options)
      if (left > 1) {
        await serve(left - 1)
      }
    }
    await serve(requests)

    expect(calls).toBe(requests)
    expect(console.spies.error).toHaveBeenCalledTimes(1)
  }
)

test('an onError is not called for its own line when tail sampling held that line until the request ended', async () => {
  const heard: string[] = []
  const plugin = logixlysia({
    config: {
      onError: ({ error }) => {
        heard.push((error as Error).message)
        if (heard.length < ENOUGH) {
          logger.info(served, 'from config.onError')
        }
      },
      sampling: { head: { INFO: 0 }, tail: { status: 200 } },
      showStartupMessage: false,
      transports: [
        {
          log: (_level, message) => {
            throw new Error(message || 'the access line')
          }
        }
      ],
      useTransportsOnly: true
    }
  })
  const { logger } = plugin.store
  const served = new Request('http://localhost/')
  const app = new Elysia().use(plugin).get('/', ({ request }) => {
    logger.warn(request, 'a warning')
    return 'ok'
  })
  await app.handle(served)
  await sleep(5)

  expect(heard).toEqual(['a warning', 'the access line'])
})
