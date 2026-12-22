import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'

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
