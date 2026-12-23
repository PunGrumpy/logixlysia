import { describe, expect, test } from 'bun:test'
import { Elysia, redirect, status } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'

const lineFor = async (path: string) => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({ config: { transports: [memory], useTransportsOnly: true } })
    )
    .get('/status-mid-stream', function* body() {
      yield 'a'
      throw status(503, 'backend gone')
    })
    .get('/undefined-mid-stream', async function* body() {
      yield 'a'
      const { promise, reject } = Promise.withResolvers<never>()
      reject()
      await promise
    })
    .get('/undefined-in-response', () => {
      let pulls = 0
      return new Response(
        new ReadableStream({
          pull: controller => {
            pulls += 1
            if (pulls > 1) {
              controller.error()
              return
            }
            controller.enqueue(new TextEncoder().encode('data: 1\n\n'))
          }
        }),
        { headers: { 'content-type': 'text/event-stream' } }
      )
    })
    .onError(() => redirect('/login'))
    .get('/status-to-redirect', () => {
      throw status(500, 'database down')
    })
  const answer = await app.handle(new Request(`http://localhost${path}`))
  try {
    await answer.text()
  } catch {
    // The body fails on purpose.
  }
  const line = await memory.waitFor(record => record.status !== undefined)
  return { answer, line }
}

describe('a failure the client got as a 2xx or 3xx', () => {
  test('a thrown status(503) after the first chunk is an error line', async () => {
    const { line } = await lineFor('/status-mid-stream')
    expect(line).toMatchObject({
      level: 'ERROR',
      message: 'backend gone',
      status: 200
    })
  })

  test('a thrown status(500) an onError turns into a redirect is an error line', async () => {
    const { answer, line } = await lineFor('/status-to-redirect')
    expect(answer.status).toBe(302)
    expect(line).toMatchObject({
      level: 'ERROR',
      message: 'database down',
      status: 302
    })
  })

  test.each(['/undefined-mid-stream', '/undefined-in-response'])(
    'a body that fails with undefined is an error line (%s)',
    async path => {
      const { line } = await lineFor(path)
      expect(line).toMatchObject({ level: 'ERROR', status: 200 })
    }
  )
})
