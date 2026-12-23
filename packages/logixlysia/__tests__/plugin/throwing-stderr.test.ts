import { afterEach, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'

const original = console.error

afterEach(() => {
  console.error = original
})

const breakConsole = (): void => {
  console.error = () => {
    throw new Error('console broke')
  }
}

test('a console.error that throws does not change the response', async () => {
  const app = new Elysia()
    .use(logixlysia({ config: { showStartupMessage: false } }))
    .get('/', ({ log }) => {
      log.error('payment declined')
      return 'ok'
    })
  breakConsole()

  const response = await app.handle(new Request('http://localhost/'))

  expect(response.status).toBe(200)
})

test('flushLogixlysia never rejects, even when console.error throws', async () => {
  const { promise: never }: PromiseWithResolvers<void> = Promise.withResolvers()
  breakConsole()

  const flushed = flushLogixlysia(
    { config: { transports: [{ flush: () => never, log: () => {} }] } },
    { timeoutMs: 10 }
  )

  await expect(flushed).resolves.toBeUndefined()
})
