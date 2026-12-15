import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { sleep } from '../_helpers/sleep'

const MAX_TRACKED = 1024
const SETTLE_MS = 20

test('a flush waits for the newest 1,024 transport writes and no older one', async () => {
  const deliveries: (() => void)[] = []
  const options: Options = {
    config: {
      disableFileLogging: true,
      disableInternalLogger: true,
      showStartupMessage: false,
      transports: [
        {
          log: () => {
            const { promise, resolve }: PromiseWithResolvers<void> =
              Promise.withResolvers()
            deliveries.push(resolve)
            return promise
          }
        }
      ]
    }
  }
  const app = new Elysia().use(logixlysia(options)).get('/', () => 'ok')
  const request = async (): Promise<void> => {
    const response = await app.handle(new Request('http://localhost/'))
    await response.text()
  }
  const flushState = (): { settled: boolean } => {
    const state = { settled: false }
    const run = async (): Promise<void> => {
      await flushLogixlysia(options)
      state.settled = true
    }
    run()
    return state
  }

  try {
    // Every request writes one record, and the first one is never delivered.
    await Promise.all(Array.from({ length: MAX_TRACKED }, request))
    expect(deliveries).toHaveLength(MAX_TRACKED)
    const whileTracked = flushState()

    await request()
    const onceDropped = flushState()
    await sleep(SETTLE_MS)
    expect(onceDropped.settled).toBe(false)

    for (const deliver of deliveries.slice(1)) {
      deliver()
    }
    await sleep(SETTLE_MS)

    expect(whileTracked.settled).toBe(false)
    expect(onceDropped.settled).toBe(true)
  } finally {
    deliveries[0]?.()
  }
})
