import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { LogixlysiaStore, SamplingConfig } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryRecord } from '../../src/testing'

const request = (id: number): Request => new Request(`http://localhost/${id}`)

/** An app whose own `onRequest` hook logs before the plugin has one. */
const appWith = (aot: boolean, sampling: SamplingConfig, early = 1) => {
  const memory = createMemoryTransport()
  const plugin = logixlysia({
    config: { sampling, transports: [memory], useTransportsOnly: true }
  })
  const app = new Elysia({ aot })
    .onRequest(({ request: received, store }) => {
      const { logger } = store as LogixlysiaStore
      for (let line = 1; line <= early; line += 1) {
        logger.info(received, `early ${line}`)
      }
    })
    .use(plugin)
    .get('/:id', ({ log, params }) => {
      log.info('late')
      if (params.id === '500') {
        throw new Error('boom')
      }
      return 'ok'
    })
  return { app, memory, plugin }
}

const linesByPath = (records: readonly MemoryRecord[]): string[] =>
  [...Map.groupBy(records, ({ path }) => path).values()].map(lines =>
    lines.map(({ message }) => message || 'access line').join(', ')
  )

describe.each([true, false])('a line before the plugin (aot: %p)', aot => {
  test('is kept or dropped with its request', async () => {
    const { app, memory } = appWith(aot, { head: { INFO: 50 } })
    await Promise.all(
      Array.from({ length: 200 }, (_, id) => app.handle(request(id)))
    )
    const kept = linesByPath(memory.records)
    // Outside these bounds once in more than 10^20 runs.
    expect(kept.length).toBeGreaterThan(30)
    expect(kept.length).toBeLessThan(170)
    expect(new Set(kept)).toEqual(new Set(['early 1, late, access line']))
  })

  test('comes back when a tail rule keeps the request', async () => {
    const { app, memory } = appWith(aot, {
      head: { INFO: 0 },
      tail: { status: 500 }
    })
    await app.handle(request(200))
    await app.handle(request(500))
    await memory.waitFor(({ level }) => level === 'ERROR')
    expect(linesByPath(memory.records)).toEqual(['early 1, late, boom'])
  })
})

test('several lines before the plugin share the roll of the request', async () => {
  const { app, memory } = appWith(true, { head: { INFO: 50 } }, 3)
  await Promise.all(
    Array.from({ length: 200 }, (_, id) => app.handle(request(id)))
  )
  expect(new Set(linesByPath(memory.records))).toEqual(
    new Set(['early 1, early 2, early 3, late, access line'])
  )
})

test('a Request that no app handles still gets a roll for each line', () => {
  const { memory, plugin } = appWith(true, {
    head: { INFO: 50 },
    tail: { status: 500 }
  })
  const job = new Request('http://localhost/nightly')
  for (let line = 0; line < 400; line += 1) {
    plugin.store.logger.info(job, 'tick')
  }
  expect(memory.records.length).toBeGreaterThan(100)
  expect(memory.records.length).toBeLessThan(300)
})
