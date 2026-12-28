import { describe, expect, test } from 'bun:test'
import { status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { HttpError, logixlysia } from '../../src'
import type { LogLevel } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { isElysia2 } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'

const failure = (): Error => new Error('db is down')

/** An error that makes its own response, as Elysia lets one do. */
const answering = (code: number, fields?: object): Error =>
  Object.assign(failure(), fields, {
    toResponse: () => new Response(null, { status: code })
  })

const nextTurn = async <T>(value: T): Promise<T> => {
  await Promise.resolve()
  return value
}

const handlers = {
  '/async': async () => await nextTurn(failure()),
  '/in-status': () => status(404, failure()),
  '/in-status-200': () => status(200, failure()),
  '/not-awaited': () => nextTurn(failure()),
  '/of-a-class': () => new TypeError('db is down'),
  '/own-answer-200': () => answering(200),
  '/own-answer-302': () => answering(302),
  '/own-answer-404': () => answering(404),
  '/own-answer-later': () =>
    Object.assign(failure(), {
      toResponse: () => nextTurn(new Response(null, { status: 404 }))
    }),
  '/own-answer-not-awaited': () => nextTurn(answering(404)),
  '/own-answer-of-another-status': () => answering(200, { status: 503 }),
  '/plain': failure,
  '/with-a-status': () => new HttpError(404, 'db is down')
}

interface Seen {
  response?: unknown
  responseValue?: unknown
  set: { status?: number | string }
}

/** A hook that gives an answer in the place of a returned error. */
const inPlace =
  (answer: (seen: Seen) => unknown) =>
  (seen: Seen): unknown =>
    (seen.responseValue ?? seen.response) instanceof Error
      ? answer(seen)
      : undefined

/** Hooks that run after those of the plugin. */
const laterHooks = {
  '/after-200': { afterHandle: inPlace(() => ({ error: 'soft' })) },
  '/after-409': {
    afterHandle: inPlace(({ set }) => {
      set.status = 409
      return { error: 'soft' }
    })
  },
  '/after-status': { afterHandle: inPlace(() => status(409, 'soft')) },
  '/after-throws': {
    afterHandle: () => {
      throw failure()
    }
  },
  '/mapped-200': { mapResponse: inPlace(() => new Response('fine')) },
  '/mapped-409': {
    mapResponse: inPlace(() => new Response('soft', { status: 409 }))
  },
  '/mapped-async': {
    mapResponse: inPlace(() => nextTurn(new Response('fine')))
  }
}

const levelOf = (code: number): LogLevel => {
  if (code >= 500) {
    return 'ERROR'
  }
  return code >= 400 ? 'WARNING' : 'INFO'
}

// Elysia 2 throws an error that is returned.
describe.skipIf(isElysia2).each(layouts)(
  'an error that is returned (%s)',
  (layout, build) => {
    const memory = createMemoryTransport()
    const app = build({
      before: root => root,
      plugin: () =>
        logixlysia({
          config: { transports: [memory], useTransportsOnly: true }
        }),
      routes: module => {
        for (const [path, handler] of Object.entries(handlers)) {
          module.get(path, handler)
        }
        for (const [path, hooks] of Object.entries(laterHooks)) {
          module.guard(hooks as object, (hooked: AnyElysia) =>
            hooked.get(path, failure)
          )
        }
        return module
          .get('/set-status', ({ set }) => {
            set.status = 'Service Unavailable'
            return failure()
          })
          .get('/frozen', () => Object.freeze(failure()))
          .guard({ beforeHandle: failure }, (guarded: AnyElysia) =>
            guarded.get('/from-a-hook', () => 'ok')
          )
      }
    })

    test.each([
      ...Object.keys(handlers),
      ...Object.keys(laterHooks),
      '/set-status',
      '/frozen',
      '/from-a-hook'
    ])(
      '%s has the status of the client, and the error of a 4xx or 5xx',
      async path => {
        memory.clear()
        const answer = await app.handle(new Request(`http://localhost${path}`))
        await memory.waitFor(() => memory.records.length > 0)

        // Elysia shows no hook of ours what a route behind a setup plugin returned.
        const isUnseen = layout === 'setup plugin' && path !== '/after-throws'
        const shown = answer.status < 400 || isUnseen ? '' : 'db is down'
        expect(
          memory.records.map(record => ({
            error: record.error?.message ?? '',
            level: record.level,
            message: record.message,
            status: record.status
          }))
        ).toEqual([
          {
            error: shown,
            level: levelOf(answer.status),
            message: shown,
            status: answer.status
          }
        ])
      }
    )
  }
)
