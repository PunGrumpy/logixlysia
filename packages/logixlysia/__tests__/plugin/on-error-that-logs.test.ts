import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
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
    // A file stands where the folder should be.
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

/** Far more than any of these needs, so that a loop ends the test, not the run. */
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
      // A sink that works gets the line of each request and of each call.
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
