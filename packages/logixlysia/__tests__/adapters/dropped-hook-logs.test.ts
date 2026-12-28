import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import type { AdapterTransport } from '../../src/adapters/shared'
import { withRedaction } from '../../src/desertant'
import type {
  NeuralRedactorSource,
  RedactingTransport
} from '../../src/desertant'
import { createHttpTransport } from '../../src/http'
import { logixlysia } from '../../src/index'
import { seededRandom } from '../_helpers/seeded'
import { sleep } from '../_helpers/sleep'
import { stubFetch } from './helpers'

const URL = 'http://localhost/'
const METHODS = ['debug', 'info', 'warn', 'error'] as const
const DOWN = { headers: { 'retry-after': '3000' }, status: 503 }

/** Requests to an app whose vendor is down and whose `onDropped` logs each loss. */
const playOutage = async (seed: number) => {
  const { pick, upTo } = seededRandom(seed)
  const method = pick(METHODS)
  const maxBatchSize = 1 + upTo(5)
  const room = maxBatchSize * (1 + upTo(4))
  const requests = maxBatchSize + room + 1 + upTo(20)
  const stub = stubFetch([DOWN, { status: 200 }])
  const lost: number[] = []
  const transport: AdapterTransport = createHttpTransport({
    body: entries =>
      JSON.stringify(entries.map(entry => entry.message || 'request')),
    headers: {},
    name: 'Test',
    options: {
      maxBatchSize,
      maxPendingBatches: room / maxBatchSize,
      onDropped: ({ count }) => {
        lost.push(count)
        plugin.store.logger[method](new Request(URL), 'lost')
      },
      onError: () => {},
      retries: 0
    },
    url: 'https://ingest.example/v1'
  })
  const plugin: ReturnType<typeof logixlysia> = logixlysia({
    config: { transports: [transport], useTransportsOnly: true }
  })
  const app = new Elysia().use(plugin).get('/', () => 'ok')
  try {
    const serve = async (left: number): Promise<void> => {
      if (left > 0) {
        await app.handle(new Request(URL))
        await serve(left - 1)
      }
    }
    await serve(requests)
    await transport.flush()
    const stored: string[] = stub.calls
      .slice(1)
      .flatMap(call => JSON.parse(call.body))
    return { lost, requests, stored }
  } finally {
    stub.restore()
  }
}

test.each(Array.from({ length: 40 }, (_, seed) => seed))(
  'an onDropped that logs is called once for a lost line, and every request is stored or counted, seed %p',
  async seed => {
    const { lost, requests, stored } = await playOutage(seed)
    const kept = stored.filter(message => message === 'request').length
    const counted = lost.reduce((sum, count) => sum + count, 0)

    expect(lost.length).toBeGreaterThan(1)
    expect(lost.length).toBeLessThanOrEqual(requests)
    expect(kept + counted).toBeGreaterThanOrEqual(requests)
    // The hook's own lines are counted too when a louder one takes their place.
    expect(kept + counted).toBeLessThanOrEqual(requests + lost.length)
  }
)

test('an onDropped that logs is called once for a line logged after close()', async () => {
  let calls = 0
  const transport: AdapterTransport = createHttpTransport({
    body: () => '',
    headers: {},
    name: 'Test',
    options: {
      onDropped: () => {
        calls += 1
        transport.log('WARNING', 'lost')
      }
    },
    url: 'https://ingest.example/v1'
  })
  await transport.close()
  transport.log('INFO', 'late')
  transport.log('INFO', 'later')

  expect(calls).toBe(2)
})

const never = (): Promise<never> => Promise.withResolvers<never>().promise
const fail = (): never => {
  throw new Error('broken')
}
const echo = (text: string) => ({ redactedText: text })

/** Each way `withRedaction` loses the one record logged last, and the hooks that hear of it. */
const LOSSES = [
  {
    before: ['fills the queue'],
    hooks: ['onDropped', 'onError'],
    source: { redaction: never },
    why: 'the queue is full'
  },
  {
    before: [],
    hooks: ['onDropped', 'onError'],
    source: fail,
    why: 'the model does not load'
  },
  {
    before: [],
    hooks: ['onDropped', 'onError'],
    source: { redaction: fail },
    why: 'the model fails'
  },
  {
    before: [],
    hooks: ['onError'],
    source: { redaction: echo },
    why: 'the wrapped transport fails'
  },
  {
    before: [],
    closes: true,
    hooks: ['onDropped'],
    source: { redaction: echo },
    why: 'it came after close()'
  }
]

test.each(LOSSES.flatMap(loss => loss.hooks.map(hook => ({ ...loss, hook }))))(
  'an $hook of withRedaction that logs is called once for a record lost because $why',
  async ({ before, closes, hook, source }) => {
    let calls = 0
    const transport: RedactingTransport = withRedaction(
      { log: fail },
      source as unknown as NeuralRedactorSource,
      {
        maxQueue: 1,
        onError: () => {},
        [hook]: () => {
          calls += 1
          // Bounded, because the calls would otherwise never end.
          if (calls < 100) {
            transport.log('WARNING', 'lost')
          }
        }
      }
    )
    for (const message of before) {
      transport.log('INFO', message)
    }
    if (closes) {
      await transport.close()
    }
    transport.log('INFO', 'the record')
    await sleep(20)

    expect(calls).toBe(1)
  }
)
