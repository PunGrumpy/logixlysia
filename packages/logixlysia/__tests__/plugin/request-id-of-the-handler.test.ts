import { expect, test } from 'bun:test'
import { logixlysia } from '../../src'
import { layouts } from '../_helpers/layouts'

test.each(layouts)(
  'a handler has the last word on the request id header, %s',
  async (_layout, build) => {
    const app = build({
      before: outer => outer,
      plugin: () =>
        logixlysia({
          config: { disableInternalLogger: true, requestId: true }
        }),
      routes: routed =>
        routed
          .onAfterHandle(({ request, set }) => {
            if (request.url.endsWith('/assigned-then-changed')) {
              set.headers['X-Request-Id'] = 'mine'
              throw new Error('failed after the plugin')
            }
          })
          .get('/kept', () => 'ok')
          .get('/removed', ({ set }) => {
            delete set.headers['X-Request-Id']
            return 'ok'
          })
          .get('/changed', ({ set }) => {
            set.headers['X-Request-Id'] = 'mine'
            return 'ok'
          })
          .get('/removed-then-assigned', ({ set }) => {
            delete set.headers['X-Request-Id']
            set.headers = { 'x-frame-options': 'DENY' }
            return 'ok'
          })
          .get('/changed-then-assigned', ({ set }) => {
            set.headers['X-Request-Id'] = 'mine'
            set.headers = { ...set.headers, 'x-frame-options': 'DENY' }
            return 'ok'
          })
          .get('/assigned-then-changed', ({ set }) => {
            set.headers = { 'x-frame-options': 'DENY' }
            return 'ok'
          })
    })
    const ids = await Array.fromAsync(
      [
        '/kept',
        '/removed',
        '/changed',
        '/removed-then-assigned',
        '/changed-then-assigned',
        '/assigned-then-changed'
      ],
      async path => {
        const { headers } = await app.handle(
          new Request(`http://localhost${path}`, {
            headers: { 'x-request-id': 'sent' }
          })
        )
        return headers.get('x-request-id')
      }
    )
    expect(ids).toEqual(['sent', null, 'mine', null, 'mine', 'mine'])
  }
)
