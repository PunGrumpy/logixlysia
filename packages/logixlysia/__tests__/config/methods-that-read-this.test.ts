import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type {
  Enricher,
  EnricherResponseInput,
  LogixlysiaConfig,
  RequestOutcome
} from '../../src'
import { createMemoryTransport } from '../../src/testing'

const serve = (config: LogixlysiaConfig) => {
  const memory = createMemoryTransport()
  const reported: unknown[] = []
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          ...config,
          onError: ({ error }) => {
            reported.push(error)
          },
          transports: [memory],
          useTransportsOnly: true
        }
      })
    )
    .get('/:id', () => 'ok')
  return {
    get: (id: string) => app.handle(new Request(`http://localhost/${id}`)),
    memory,
    reported
  }
}

test('an enricher written as a class reads its own fields', async () => {
  class RegionEnricher implements Enricher {
    readonly region: string
    constructor(region: string) {
      this.region = region
    }
    request() {
      return { region: this.region }
    }
    response({ status }: EnricherResponseInput) {
      return { answered: `${this.region} ${status}` }
    }
  }
  const { get, memory, reported } = serve({
    enrichers: [new RegionEnricher('eu')]
  })
  await get('1')
  expect(reported).toEqual([])
  expect(memory.last()?.context).toEqual({ answered: 'eu 200', region: 'eu' })
})

test('a request id generator counts in its own object', async () => {
  const ids = {
    generator() {
      this.next += 1
      return `req-${this.next}`
    },
    next: 0
  }
  const { get, memory, reported } = serve({ requestId: ids })
  await get('1')
  await get('2')
  expect(reported).toEqual([])
  expect(memory.records.map(({ requestId }) => requestId)).toEqual([
    'req-1',
    'req-2'
  ])
})

test('a tail rule reads the fields of its own object', async () => {
  const tail = {
    keep({ pathname }: RequestOutcome) {
      return pathname === this.path
    },
    path: '/vip'
  }
  const { get, memory, reported } = serve({
    sampling: { head: { INFO: 0 }, tail }
  })
  await get('guest')
  await get('vip')
  expect(reported).toEqual([])
  expect(memory.records.map(({ path }) => path)).toEqual(['/vip'])
})
