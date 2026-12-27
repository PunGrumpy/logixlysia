import { describe, expect, test } from 'bun:test'
import { setImmediate } from 'node:timers/promises'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { laterTurns } from '../_helpers/later-turns'
import { layouts } from '../_helpers/layouts'
import { sleep } from '../_helpers/sleep'

const buildApp = (memory: MemoryTransport, aot: boolean) => {
  let generated = 0
  let dispatch = 0

  return new Elysia({ aot })
    .use(
      logixlysia({
        config: {
          requestId: {
            generator: () => {
              generated += 1
              return `generated-${generated}`
            }
          },
          transports: [memory],
          useTransportsOnly: true
        }
      })
    )
    .get('/reused', ({ log }) => {
      dispatch += 1
      log.mergeContext({ dispatch })
      if (dispatch === 1) {
        log.mergeContext({ firstOnly: true })
      }
      return 'ok'
    })
}

describe('a Request dispatched again after it finished', () => {
  test.each(layouts)('is timed from its new start, %s', async (_, build) => {
    const memory = createMemoryTransport()
    const app = build({
      before: each => each,
      plugin: () =>
        logixlysia({
          config: { transports: [memory], useTransportsOnly: true }
        }),
      routes: each => each.get('/', () => 'ok')
    })
    const request = new Request('http://localhost/')

    await app.handle(request)
    await sleep(30)
    const start = performance.now()
    await app.handle(request)
    await laterTurns()

    expect(memory.records).toHaveLength(2)
    expect(memory.last()?.durationMs).toBeLessThan(performance.now() - start)
  })

  test.each([true, false])(
    'a deferred error keeps the failed visit and its buffered line (aot: %p)',
    async aot => {
      const memory = createMemoryTransport()
      let visit = 0
      const plugin = logixlysia({
        config: {
          requestId: true,
          sampling: { head: { INFO: 0 }, tail: { status: 500 } },
          transports: [memory],
          useTransportsOnly: true
        }
      })
      const app = new Elysia({ aot }).group('/api', group =>
        group.use(plugin).get('/retry', ({ log, set }) => {
          visit += 1
          log.mergeContext({ visit })
          log.info(`visit ${visit}`)
          if (visit === 1) {
            throw new Error('busy')
          }
          set.status = 201
          return 'ok'
        })
      )
      const request = new Request('http://localhost/api/retry')
      const first = await app.handle(request)
      await first.text()
      const second = await app.handle(request)
      await second.text()
      expect(second.status).toBe(201)

      const error = await memory.waitFor(line => line.status === 500)
      expect(error.context).toMatchObject({
        requestId: first.headers.get('x-request-id'),
        visit: 1
      })
      expect(memory.records.map(line => line.message)).toEqual([
        'visit 1',
        'busy'
      ])
    }
  )

  test.each([true, false])(
    'a later instance keeps the route and status (aot: %p)',
    async aot => {
      const memory = createMemoryTransport()
      const config = { transports: [memory], useTransportsOnly: true }
      let visit = 0
      const first = logixlysia({ config: { ...config, requestId: true } })
      const second = new Elysia()
        .use(logixlysia({ config }))
        .get('/b/:id', async ({ log, set }) => {
          visit += 1
          if (visit === 2) {
            await setImmediate()
            set.status = 201
            log.mergeContext({ second: true })
          }
          return 'b'
        })
      const app = new Elysia({ aot })
        .use(new Elysia().use(first).get('/a', () => 'a'))
        .use(second)
      const request = new Request('http://localhost/b/42')

      const one = await app.handle(request)
      const two = await app.handle(request)

      expect(two.headers.get('x-request-id')).toBeString()
      expect(two.headers.get('x-request-id')).not.toBe(
        one.headers.get('x-request-id')
      )
      expect(memory.records.map(line => line.route)).toEqual([
        '/b/:id',
        '/b/:id'
      ])
      expect(memory.last()).toMatchObject({
        status: 201,
        context: { second: true }
      })
    }
  )

  test('a late hook still logs against the visit that registered it', async () => {
    const memory = createMemoryTransport()
    const started: PromiseWithResolvers<void> = Promise.withResolvers()
    const logged: PromiseWithResolvers<void> = Promise.withResolvers()
    let visit = 0
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            requestId: true,
            transports: [memory],
            useTransportsOnly: true
          }
        })
      )
      .onAfterResponse(async ({ log, responseValue }) => {
        if (responseValue === 'first') {
          await started.promise
          log.mergeContext({ fromFirst: true })
          log.info('late')
          logged.resolve()
        }
      })
      .get('/', async () => {
        visit += 1
        if (visit === 1) {
          return 'first'
        }
        started.resolve()
        await logged.promise
        return 'second'
      })
    const request = new Request('http://localhost/')
    const first = await app.handle(request)
    await app.handle(request)

    expect(memory.find(line => line.message === 'late')).toMatchObject({
      context: { fromFirst: true },
      requestId: first.headers.get('x-request-id')
    })
    expect(memory.last()?.context).not.toHaveProperty('fromFirst')
  })

  test('a failure only rescues the first visit from sampling', async () => {
    const memory = createMemoryTransport()
    let visit = 0
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            sampling: { head: { INFO: 0 }, tail: { status: 500 } },
            transports: [memory],
            useTransportsOnly: true
          }
        })
      )
      .get('/', ({ log, set }) => {
        visit += 1
        log.info(`visit ${visit}`)
        set.status = visit === 1 ? 503 : 200
        return 'done'
      })
    const request = new Request('http://localhost/')

    await app.handle(request)
    await app.handle(request)

    expect(memory.records.map(line => line.message || line.status)).toEqual([
      'visit 1',
      503
    ])
  })

  test.each([
    ['default', true],
    ['aot: false', false]
  ])('logs each dispatch with fresh state (%s)', async (_name, aot) => {
    const memory = createMemoryTransport()
    const app = buildApp(memory, aot)
    const request = new Request('http://localhost/reused')

    const first = await app.handle(request)
    const second = await app.handle(request)

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(first.headers.get('x-request-id')).toBe('generated-1')
    expect(second.headers.get('x-request-id')).toBe('generated-2')

    const lines = memory.filter(
      record => record.message === '' && record.status === 200
    )
    expect(lines).toHaveLength(2)
    expect(lines.map(line => line.requestId)).toStrictEqual([
      'generated-1',
      'generated-2'
    ])
    expect(lines[0]?.context).toMatchObject({ dispatch: 1, firstOnly: true })
    expect(lines[1]?.context).toMatchObject({ dispatch: 2 })
    expect(lines[1]?.context).not.toHaveProperty('firstOnly')
  })
})
