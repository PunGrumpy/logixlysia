import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { isElysia2 } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'
import { sleep } from '../_helpers/sleep'

test.each([
  ['/ok', 200],
  ['/fails', 500]
])(
  'the response carries the request id when a handler assigns set.headers (%s)',
  async (path, status) => {
    const memory = createMemoryTransport()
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
      .get('/ok', ({ set }) => {
        set.headers = { 'cache-control': 'no-store' }
        return 'ok'
      })
      .get('/fails', ({ set }) => {
        set.headers = { 'cache-control': 'no-store' }
        throw new Error('boom')
      })

    const answer = await app.handle(new Request(`http://localhost${path}`))
    const line = await memory.waitFor(record => record.status === status)

    expect(answer.headers.get('cache-control')).toBe('no-store')
    expect(line.requestId).toBeString()
    expect(answer.headers.get('x-request-id')).toBe(line.requestId ?? '')
  }
)

test('a headers object shared by requests gives each response its own id', async () => {
  const shared = Object.freeze({ 'cache-control': 'no-store' })
  const app = new Elysia()
    .use(
      logixlysia({
        config: { disableInternalLogger: true, requestId: true }
      })
    )
    .get('/', ({ set }) => {
      set.headers = shared
      return 'ok'
    })
  const ids = await Promise.all(
    ['first', 'second'].map(async id => {
      const answer = await app.handle(
        new Request('http://localhost/', { headers: { 'x-request-id': id } })
      )
      return answer.headers.get('x-request-id')
    })
  )
  expect(ids).toEqual(['first', 'second'])
  expect(shared).toEqual({ 'cache-control': 'no-store' })
})

test('a handler can assign set.headers with request ids off', async () => {
  const app = new Elysia()
    .use(logixlysia({ config: { disableInternalLogger: true } }))
    .get('/', ({ set }) => {
      set.headers = { 'cache-control': 'no-store' }
      return 'ok'
    })
  const answer = await app.handle(new Request('http://localhost/'))
  expect(answer.status).toBe(200)
  expect(answer.headers.get('cache-control')).toBe('no-store')
})

test('a Headers instance a handler assigns carries the request id', async () => {
  const shared = new Headers({ 'cache-control': 'no-store' })
  const app = new Elysia()
    .use(
      logixlysia({ config: { disableInternalLogger: true, requestId: true } })
    )
    .get('/', ({ set }) => {
      set.headers = shared as unknown as typeof set.headers
      return 'ok'
    })
  const answer = await app.handle(
    new Request('http://localhost/', { headers: { 'x-request-id': 'first' } })
  )
  expect(answer.headers.get('cache-control')).toBe('no-store')
  expect(answer.headers.get('x-request-id')).toBe('first')
  expect(shared.has('x-request-id')).toBe(false)
})

/** A module whose routes put a new object in the place of `set.headers`. */
const moduleWith = (requestId: boolean): AnyElysia =>
  new Elysia()
    .use(logixlysia({ config: { disableInternalLogger: true, requestId } }))
    .get(`/${requestId}`, ({ set }) => {
      set.headers = { 'cache-control': 'no-store' }
      return 'ok'
    })
    .get(`/${requestId}/fails`, ({ set }) => {
      set.headers = { 'cache-control': 'no-store' }
      throw new Error('boom')
    })

test.each([
  [{}, ['true', 'true/fails', 'false', 'false/fails']],
  // Elysia runs no error hook of a module here.
  [{ aot: false }, ['true', 'false']]
] as const)(
  'a later module without a request id keeps the one of the first (%j)',
  async (options, paths) => {
    const app = new Elysia(options).use(moduleWith(true)).use(moduleWith(false))

    const ids = await Array.fromAsync(paths, async path => {
      const { headers } = await app.handle(
        new Request(`http://localhost/${path}`, {
          headers: { 'x-request-id': `of-${path.replace('/', '-')}` }
        })
      )
      return `${headers.get('x-request-id')} ${headers.get('cache-control')}`
    })

    expect(ids).toEqual(
      paths.map(path => `of-${path.replace('/', '-')} no-store`)
    )
  }
)

test('an error in a later module gets one line when a hook before it assigns set.headers', async () => {
  const memory = createMemoryTransport()
  const plugin = () =>
    logixlysia({ config: { transports: [memory], useTransportsOnly: true } })
  const app = new Elysia()
    .use(new Elysia().use(plugin()).get('/users', () => 'users'))
    .onTransform(({ set }) => {
      set.headers = { 'cache-control': 'no-store' }
    })
    .use(
      new Elysia().use(plugin()).get('/orders', () => {
        throw new Error('db down')
      })
    )

  await app.handle(new Request('http://localhost/orders'))
  await memory.waitFor(({ error }) => error?.message === 'db down')
  await sleep(20)

  expect(memory.records).toHaveLength(1)
})

/** What an app can put in the place of `set.headers`. */
const headersOf: Record<string, () => object> = {
  'a Headers': () => new Headers({ 'cache-control': 'no-store' }),
  'an empty Headers': () => new Headers(),
  'an object': () => ({ 'cache-control': 'no-store' })
}

type Assign = (context: Record<string, unknown>) => void

/** Where it can do so. */
const places: Record<string, (app: AnyElysia, assign: Assign) => AnyElysia> = {
  afterHandle: (app, assign) => app.onAfterHandle(assign),
  beforeHandle: (app, assign) => app.onBeforeHandle(assign),
  derive: (app, assign) =>
    app.derive(context => {
      assign(context)
      return {}
    }),
  mapResponse: (app, assign) => app.mapResponse(assign as never),
  onRequest: (app, assign) => app.onRequest(assign)
}

// In the other layouts Elysia adds the headers, and one that is there stays.
const wrapped = layouts.filter(
  ([layout]) =>
    !['aot: false', 'group', 'guard'].includes(layout) &&
    (isElysia2 || layout !== 'setup plugin')
)

test.each(
  wrapped.flatMap(([layout, build]) =>
    Object.entries(places).flatMap(([place, add]) =>
      Object.entries(headersOf).map(([kind, headers]) => ({
        add,
        build,
        headers,
        kind,
        layout,
        place
      }))
    )
  )
)(
  'the answer of another route gets the id of its own request next to $kind from $place, $layout',
  async ({ add, build, headers }) => {
    const app: AnyElysia = build({
      before: bare => bare,
      plugin: () =>
        logixlysia({
          config: { disableInternalLogger: true, requestId: true }
        }),
      routes: routed =>
        add(routed, ({ set }) => {
          Object.assign(set as object, { headers: headers() })
        })
          .get('/inner', () => 'inner')
          .get('/outer', () =>
            app.handle(new Request('http://localhost/inner'))
          )
    })
    const answer = await app.handle(
      new Request('http://localhost/outer', {
        headers: { 'x-request-id': 'outer' }
      })
    )

    expect(await answer.text()).toBe('inner')
    expect(answer.headers.get('x-request-id')).toBe('outer')
  }
)
