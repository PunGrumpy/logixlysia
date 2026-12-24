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
          .get('/kept', () => 'ok')
          .get('/removed', ({ set }) => {
            delete set.headers['X-Request-Id']
            return 'ok'
          })
          .get('/changed', ({ set }) => {
            set.headers['X-Request-Id'] = 'mine'
            return 'ok'
          })
    })
    const ids = await Array.fromAsync(
      ['/kept', '/removed', '/changed'],
      async path => {
        const { headers } = await app.handle(
          new Request(`http://localhost${path}`, {
            headers: { 'x-request-id': 'sent' }
          })
        )
        return headers.get('x-request-id')
      }
    )
    expect(ids).toEqual(['sent', null, 'mine'])
  }
)
