import { heapStats } from 'bun:jsc'
import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { waitFor } from '../_helpers/wait-for'

const REQUESTS = 100

const liveRequests = (): number => {
  Bun.gc(true)
  return heapStats().objectTypeCounts.Request ?? 0
}

const app = new Elysia()
  .use(
    logixlysia({
      config: {
        disableInternalLogger: true,
        requestId: true,
        useAsyncLocalStorage: true
      }
    })
  )
  .get('/response', () => new Response('ok'))
  .get('/thrown', () => {
    throw new Response('no', { status: 403 })
  })
  .get(
    '/stream',
    () =>
      new Response('data: 1\n\n', {
        headers: { 'content-type': 'text/event-stream' }
      })
  )
  .get(
    '/live-stream',
    () =>
      new Response(
        new ReadableStream({
          start: controller => {
            controller.enqueue('data: 1\n\n')
            controller.close()
          }
        }),
        { headers: { 'content-type': 'text/event-stream' } }
      )
  )

test.each(['/response', '/thrown', '/stream', '/live-stream'])(
  'a finished request is garbage collected (%s)',
  async path => {
    const visit = async (): Promise<void> => {
      const answer = await app.handle(new Request(`http://localhost${path}`))
      await answer.text()
    }
    await visit()
    const before = liveRequests()
    await Promise.all(Array.from({ length: REQUESTS }, visit))
    await waitFor(() => liveRequests() - before < REQUESTS / 2)
    expect(liveRequests() - before).toBeLessThan(REQUESTS / 2)
  }
)
