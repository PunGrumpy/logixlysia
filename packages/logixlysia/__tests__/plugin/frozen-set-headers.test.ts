import { describe, expect, test } from 'bun:test'
import { Elysia, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { layouts } from '../_helpers/layouts'
import { waitFor } from '../_helpers/wait-for'

const ways: [string, (app: AnyElysia) => AnyElysia][] = [
  ['in the handler', app => app],
  [
    'as an object assigned before the plugin',
    app =>
      app.onRequest(({ set }) => {
        set.headers = Object.freeze({ 'x-frame-options': 'DENY' })
      })
  ],
  [
    'before the plugin',
    app =>
      app.onRequest(({ set }) => {
        Object.freeze(set.headers)
      })
  ]
]

const routes = (app: AnyElysia): AnyElysia =>
  app
    .derive(({ set }) => ({ outgoing: set.headers }))
    .get('/text', () => 'ok')
    .get('/json', () => ({ ok: true }))
    .get('/response', () => new Response('made', { status: 201 }))
    .get('/status', () => status(404, 'gone'))
    .get('/throws', () => {
      throw new Error('boom')
    })
    .get('/writes', ({ outgoing }) => {
      outgoing['x-late'] = '1'
      return 'ok'
    })
    .get('/freezes', ({ outgoing }) => {
      Object.freeze(outgoing)
      return 'ok'
    })

const PATHS = [
  '/freezes',
  '/json',
  '/response',
  '/status',
  '/text',
  '/throws',
  '/writes'
]

const answersOf = (app: AnyElysia) =>
  Promise.all(
    PATHS.map(async path => {
      const answer = await app.handle(new Request(`http://localhost${path}`))
      const { 'x-request-id': id, ...headers } = Object.fromEntries(
        answer.headers
      )
      const body = await answer.text()
      return { id, ofTheApp: { body, headers, path, status: answer.status } }
    })
  )

describe.each(layouts)('set.headers an app freezes (%s)', (_layout, build) => {
  test.each(ways)(
    'keep the answer of the app, the id and the line of every request (%s)',
    async (_way, before) => {
      const memory = createMemoryTransport()
      const app = build({
        before,
        plugin: () =>
          logixlysia({
            config: {
              requestId: true,
              transports: [memory],
              useTransportsOnly: true
            }
          }),
        routes
      })
      const alone = build({ before, plugin: () => new Elysia(), routes })

      const answers = await answersOf(app)
      const answersAlone = await answersOf(alone)
      expect(answers.map(({ ofTheApp }) => ofTheApp)).toEqual(
        answersAlone.map(({ ofTheApp }) => ofTheApp)
      )

      await waitFor(() => memory.records.length >= PATHS.length)
      const lines = memory.records.map(
        ({ context, path, status: logged }) =>
          `${path} ${logged} ${context?.requestId}`
      )
      expect(lines.toSorted()).toEqual(
        answers.map(
          ({ id, ofTheApp }) => `${ofTheApp.path} ${ofTheApp.status} ${id}`
        )
      )
    }
  )
})
