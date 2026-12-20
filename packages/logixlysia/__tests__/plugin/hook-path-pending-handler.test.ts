import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src/index'
import type { MemoryTransport } from '../../src/testing'
import { createMemoryTransport } from '../../src/testing'
import { isElysia2 } from '../_helpers/elysia'

const HANDLER_MS = 30

const plugin = (transport: MemoryTransport) =>
  logixlysia({
    config: {
      showStartupMessage: false,
      transports: [transport],
      useTransportsOnly: true
    }
  })

const work = async (
  outcome: string,
  ms = HANDLER_MS
): Promise<Response | string> => {
  if (ms > 0) {
    await Bun.sleep(ms)
  }
  if (outcome === 'reject') {
    throw new Error('late failure')
  }
  return outcome === 'response' ? new Response('made', { status: 201 }) : 'done'
}

// Elysia reads the handler's source to decide whether to await it, and does
// not see a promise returned from a branch like this one.
const slow = ({ query }: { query: Record<string, string> }) =>
  query.skip ? 'skipped' : work(query.outcome ?? '')

const mounts = [
  {
    build: (transport: MemoryTransport) =>
      new Elysia().group('', group =>
        group.use(plugin(transport)).get('/slow', slow)
      ),
    label: 'inside group()'
  },
  {
    build: (transport: MemoryTransport) =>
      new Elysia()
        .use(new Elysia({ name: 'first' }).use(plugin(createMemoryTransport())))
        .use(
          new Elysia({ name: 'second' })
            .use(plugin(transport))
            .get('/slow', slow)
        ),
    label: 'on a second instance'
  }
]

// Elysia 2 awaits every handler before `mapResponse`, so there a promise that
// rejects or never settles is the answer itself.
const replacedPromises = [
  { ms: 0, outcome: 'response' },
  { ms: 10, outcome: 'response' },
  ...(isElysia2
    ? []
    : [
        { ms: 10, outcome: 'reject' },
        { ms: 60_000, outcome: 'response' }
      ])
]

test.each(replacedPromises)(
  'a mapResponse that answers instead of the promise decides the line ($outcome after $ms ms)',
  async ({ ms, outcome }) => {
    const transport = createMemoryTransport()
    const app = new Elysia().group('', group =>
      group
        .use(plugin(transport))
        .mapResponse(() => new Response('mapped', { status: 202 }))
        .get('/slow', ({ query }) =>
          query.skip ? 'skipped' : work(outcome, ms)
        )
    )
    const response = await app.handle(new Request('http://localhost/slow'))
    const record = await transport.waitFor(() => true)
    await Bun.sleep(HANDLER_MS)

    expect(response.status).toBe(202)
    expect(transport.records).toHaveLength(1)
    expect(record).toMatchObject({ level: 'INFO', status: 202 })
    expect(record.error).toBeUndefined()
  }
)

test.each([
  { label: 'the settled promise', mapped: undefined, status: 201 },
  { label: 'a mapResponse', mapped: 202, status: 202 }
])(
  'a flush right after the answer waits for the line ($label)',
  async ({ mapped, status }) => {
    const transport = createMemoryTransport()
    const app = new Elysia().group('', group =>
      group
        .use(plugin(transport))
        .mapResponse(() =>
          mapped === undefined
            ? undefined
            : new Response('mapped', { status: mapped })
        )
        .get('/slow', ({ query }) =>
          query.skip ? 'skipped' : work('response', 0)
        )
    )
    await app.handle(new Request('http://localhost/slow'))
    await flushLogixlysia({ config: { transports: [transport] } })

    expect(transport.records).toMatchObject([{ status }])
  }
)

describe.each(mounts)(
  'a handler Elysia does not await, $label',
  ({ build }) => {
    test.each([
      { level: 'INFO', outcome: 'resolve', status: 200 },
      { level: 'INFO', outcome: 'response', status: 201 },
      { level: 'ERROR', outcome: 'reject', status: 500 }
    ])(
      'is logged once with the answer the client got ($outcome)',
      async ({ level, outcome, status }) => {
        const transport = createMemoryTransport()
        const app = build(transport)
        // Bun's own answer to a rejected fetch, without printing the error.
        const server = Bun.serve({
          error: () => new Response('failed', { status: 500 }),
          fetch: request => app.handle(request),
          port: 0
        })
        try {
          const response = await fetch(
            new URL(`/slow?outcome=${outcome}`, server.url)
          )
          await response.text()
          const record = await transport.waitFor(() => true)
          await Bun.sleep(HANDLER_MS)

          expect(response.status).toBe(status)
          expect(transport.records).toHaveLength(1)
          expect(record).toMatchObject({ level, status })
          expect(record.durationMs).toBeGreaterThanOrEqual(HANDLER_MS - 5)
          expect(record.error?.message).toBe(
            outcome === 'reject' ? 'late failure' : undefined
          )
        } finally {
          await server.stop(true)
        }
      }
    )
  }
)
