import { describe, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { LogDetails, Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'
import { createTempDir, removeTempDir } from '../_helpers/tmp'
import { waitFor } from '../_helpers/wait-for'

const WAIT_MS = 40
const MIN_GAP_MS = 30

const sampling: NonNullable<Options['config']>['sampling'] = {
  head: { INFO: 0 },
  tail: { status: 500 }
}

const optionsFor = (config: NonNullable<Options['config']>): Options => ({
  config: { disableFileLogging: true, ...config }
})

const buildApp = (options: Options) =>
  new Elysia()
    .use(logixlysia(options))
    .get('/slow-failure', async ({ log }) => {
      log.info('step one')
      await sleep(WAIT_MS)
      throw new Error('checkout failed')
    })

const request = () => new Request('http://localhost/slow-failure')

const leadingToken = (line: string | undefined): string =>
  line?.split(' ')[0] ?? ''

describe('a record replayed by tail sampling', () => {
  test('reaches a transport with the time it was logged', async () => {
    const received: { level: string; message: string; time?: Date }[] = []
    const app = buildApp(
      optionsFor({
        disableInternalLogger: true,
        sampling,
        transports: [
          {
            log: (level, message, _meta, details?: LogDetails) => {
              received.push({ level, message, time: details?.time })
            }
          }
        ]
      })
    )

    await app.handle(request())
    await waitFor(() => received.some(record => record.level === 'ERROR'))

    const stepOne = received.find(record => record.message === 'step one')
    const failure = received.find(record => record.level === 'ERROR')
    expect(stepOne?.time).toBeInstanceOf(Date)
    expect(failure?.time).toBeInstanceOf(Date)
    expect(
      (failure?.time?.getTime() ?? 0) - (stepOne?.time?.getTime() ?? 0)
    ).toBeGreaterThanOrEqual(MIN_GAP_MS)
  })

  test('keeps the time it was logged on a JSON console line', async () => {
    const { restore, spies } = spyConsole()
    try {
      const app = buildApp(optionsFor({ consoleFormat: 'json', sampling }))
      await app.handle(request())
      await waitFor(() => spies.error.mock.calls.length > 0)
    } finally {
      restore()
    }

    const lines = [...spies.info.mock.calls, ...spies.error.mock.calls].map(
      call => JSON.parse(String(call[0])) as Record<string, unknown>
    )
    const stepOne = lines.find(line => line.message === 'step one')
    const failure = lines.find(line => line.level === 'ERROR')
    expect(
      Date.parse(String(failure?.timestamp)) -
        Date.parse(String(stepOne?.timestamp))
    ).toBeGreaterThanOrEqual(MIN_GAP_MS)
  })

  test('keeps the time it was logged on a text console line', async () => {
    const { restore, spies } = spyConsole()
    try {
      const app = buildApp(
        optionsFor({
          customLogFormat: '{epoch} {level} {message}',
          sampling,
          useColors: false
        })
      )
      await app.handle(request())
      await waitFor(() => spies.error.mock.calls.length > 0)
    } finally {
      restore()
    }

    const lines = [...spies.info.mock.calls, ...spies.error.mock.calls].map(
      call => String(call[0])
    )
    const stepOne = lines.find(line => line.includes('step one'))
    const failure = lines.find(line => line.includes('ERROR'))
    expect(stepOne).toBeDefined()
    expect(failure).toBeDefined()
    expect(
      Number(leadingToken(failure)) - Number(leadingToken(stepOne))
    ).toBeGreaterThanOrEqual(MIN_GAP_MS)
  })

  test('keeps the time it was logged on a text file line', async () => {
    const dir = await createTempDir()
    try {
      const logFilePath = path.join(dir, 'app.log')
      const options = optionsFor({
        disableFileLogging: false,
        disableInternalLogger: true,
        logFilePath,
        sampling
      })
      await buildApp(options).handle(request())
      await flushLogixlysia(options)
      const content = await readFile(logFilePath, 'utf-8')
      const lines = content.split('\n')

      const stepOne = lines.find(line => line.includes('step one'))
      const failure = lines.find(line => line.includes(' ERROR '))
      expect(stepOne).toBeDefined()
      expect(failure).toBeDefined()
      expect(
        Date.parse(leadingToken(failure)) - Date.parse(leadingToken(stepOne))
      ).toBeGreaterThanOrEqual(MIN_GAP_MS)
    } finally {
      await removeTempDir(dir)
    }
  })
})
