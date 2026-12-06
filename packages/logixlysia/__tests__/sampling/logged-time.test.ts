import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { LogDetails, Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

const WAIT_MS = 40
const MIN_GAP_MS = 30

const sampling: NonNullable<Options['config']>['sampling'] = {
  head: { INFO: 0 },
  tail: { status: 500 }
}

const buildApp = (config: NonNullable<Options['config']>) =>
  new Elysia()
    .use(logixlysia({ config: { disableFileLogging: true, ...config } }))
    .get('/slow-failure', async ({ log }) => {
      log.info('step one')
      await sleep(WAIT_MS)
      throw new Error('checkout failed')
    })

const request = () => new Request('http://localhost/slow-failure')

describe('a record replayed by tail sampling', () => {
  test('reaches a transport with the time it was logged', async () => {
    const received: { level: string; message: string; time?: Date }[] = []
    const app = buildApp({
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
      const app = buildApp({ consoleFormat: 'json', sampling })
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
})
