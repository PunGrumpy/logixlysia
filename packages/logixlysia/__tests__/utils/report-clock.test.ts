import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createHttpTransport } from '../../src/adapters/shared'
import { withRedaction } from '../../src/desertant'
import { spyConsole } from '../_helpers/console'
import { stubFetch } from '../adapters/helpers'

const HOUR_MS = 3_600_000

const refuse = (): never => {
  throw new Error('refused')
}

/** One failure of each part that limits its own reports to one every five seconds. */
const FAILURES: Record<string, () => () => Promise<unknown>> = {
  'a batching transport': () => {
    const transport = createHttpTransport({
      body: refuse,
      headers: {},
      name: 'Test',
      options: { maxBatchSize: 1 },
      url: 'https://ingest.example/v1'
    })
    // The failure of a request that `log()` starts goes to its caller, so the
    // entry waits behind one in flight.
    return async () => {
      const [first] = [
        transport.log('INFO', 'first'),
        transport.log('INFO', '')
      ]
      await Promise.allSettled([first])
      await Bun.sleep(5)
    }
  },
  'a sink of the plugin': () => {
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            transports: [{ log: refuse }],
            useTransportsOnly: true
          }
        })
      )
      .get('/', () => 'ok')
    return () => Promise.resolve(app.handle(new Request('http://localhost/')))
  },
  'the redaction wrapper': () => {
    const transport = withRedaction({ log: () => {} }, () =>
      Promise.reject(new Error('no model'))
    )
    return async () => {
      transport.log('INFO', 'line')
      await transport.flush()
    }
  }
}

afterEach(() => {
  setSystemTime()
})

test.each(Object.keys(FAILURES))(
  '%s still reports after the wall clock was set back',
  async name => {
    const stub = stubFetch([{ status: 500 }])
    const console = spyConsole(['error'])
    try {
      // Past the five seconds after any report of an earlier test.
      setSystemTime(new Date(Date.now() + HOUR_MS))
      const fail = FAILURES[name]?.()
      await fail?.()
      const before = console.spies.error.mock.calls.length
      expect(before).toBeGreaterThan(0)
      await fail?.()
      expect(console.spies.error).toHaveBeenCalledTimes(before)

      setSystemTime(new Date(Date.now() - HOUR_MS))
      await fail?.()
      expect(console.spies.error).toHaveBeenCalledTimes(before + 1)
    } finally {
      console.restore()
      stub.restore()
    }
  }
)
