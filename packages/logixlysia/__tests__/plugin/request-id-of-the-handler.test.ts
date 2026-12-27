import { expect, test } from 'bun:test'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { layouts } from '../_helpers/layouts'

const assigning =
  (headers?: Record<string, string>) =>
  (app: AnyElysia): AnyElysia =>
    app.onRequest(({ set }) => {
      set.headers = headers as Record<string, string>
    })

const cases = layouts.flatMap(([layout, build]) => [
  { before: (app: AnyElysia) => app, build, name: layout },
  { before: assigning({}), build, name: `${layout}, one object for all` }
])

test.each(cases)(
  'a handler has the last word on the request id header, $name',
  async ({ before, build }) => {
    const app = build({
      before,
      plugin: () =>
        logixlysia({
          config: { disableInternalLogger: true, requestId: true }
        }),
      routes: routed =>
        routed
          .onAfterHandle(({ request, set }) => {
            if (request.url.endsWith('/assigned-then-changed')) {
              set.headers['X-Request-Id'] = 'changed last'
              throw new Error('failed after the plugin')
            }
          })
          .get('/kept', () => 'ok')
          .get('/removed', ({ set }) => {
            delete set.headers['X-Request-Id']
            return 'ok'
          })
          .get('/changed', ({ set }) => {
            set.headers['X-Request-Id'] = 'changed'
            return 'ok'
          })
          .get('/removed-then-assigned', ({ set }) => {
            delete set.headers['X-Request-Id']
            set.headers = { 'x-frame-options': 'DENY' }
            return 'ok'
          })
          .get('/changed-then-assigned', ({ set }) => {
            set.headers['X-Request-Id'] = 'changed first'
            set.headers = { ...set.headers, 'x-frame-options': 'DENY' }
            return 'ok'
          })
          .get('/assigned-then-changed', ({ set }) => {
            set.headers = { 'x-frame-options': 'DENY' }
            return 'ok'
          })
          .get('/spread', ({ set }) => {
            set.headers = { ...set.headers, 'X-Request-Id': 'spread' }
            return 'ok'
          })
          .get('/lower-case', ({ set }) => {
            set.headers = { 'x-request-id': 'lower case' }
            return 'ok'
          })
          .get('/instance', ({ set }) => {
            const headers = new Headers({ 'x-request-id': 'instance' })
            Reflect.set(set, 'headers', headers)
            return 'ok'
          })
    })
    const wanted: [string, string | null][] = [
      ['/kept', 'sent'],
      ['/removed', null],
      ['/changed', 'changed'],
      ['/removed-then-assigned', null],
      ['/changed-then-assigned', 'changed first'],
      ['/assigned-then-changed', 'changed last'],
      ['/spread', 'spread'],
      ['/lower-case', 'lower case'],
      ['/instance', 'instance']
    ]
    const ids = await Array.fromAsync(wanted, async ([path]) => {
      const { headers } = await app.handle(
        new Request(`http://localhost${path}`, {
          headers: { 'x-request-id': 'sent' }
        })
      )
      return [path, headers.get('x-request-id')]
    })
    expect(ids).toEqual(wanted)
  }
)

test.each(layouts)(
  'an app without set.headers gets the request id, %s',
  async (_layout, build) => {
    const app = build({
      before: assigning(),
      plugin: () =>
        logixlysia({
          config: { disableInternalLogger: true, requestId: true }
        }),
      routes: routed => routed.get('/', () => 'ok')
    })
    const answer = await app.handle(
      new Request('http://localhost/', { headers: { 'x-request-id': 'sent' } })
    )

    expect(answer.headers.get('x-request-id')).toBe('sent')
    expect(await answer.text()).toBe('ok')
  }
)
