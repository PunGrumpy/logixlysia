import { beforeAll, describe, expect, test } from 'bun:test'
import { Elysia, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import type { RequestScopedLogger } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { laterTurns } from '../_helpers/later-turns'

type Fill = (app: AnyElysia) => AnyElysia
type Place = (app: AnyElysia, plugin: AnyElysia, fill: Fill) => AnyElysia

/** Ends a request, after it told the request's `log` something. */
const telling =
  (end: () => unknown) =>
  ({ log }: Record<string, RequestScopedLogger>): never => {
    log.mergeContext({ user: 'u1' })
    return end() as never
  }

const fail = (): never => {
  throw new Error('boom')
}

const answer = (code: number) => (): unknown => status(code)

const UNPARSED = 'a body that does not parse'

const ENDINGS: Record<string, Fill> = {
  'a beforeHandle that answers': app =>
    app.onBeforeHandle(telling(answer(400))).get('/', () => 'late'),
  'a beforeHandle that throws': app =>
    app.onBeforeHandle(telling(fail)).get('/', () => 'late'),
  [UNPARSED]: app => app.post('/', telling(answer(200))),
  'a derive that answers': app =>
    app.derive(telling(answer(403))).get('/', () => 'late'),
  'a derive that throws': app =>
    app.derive(telling(fail)).get('/', () => 'late'),
  'a status()': app => app.get('/', telling(answer(418))),
  'a thrown Response': app =>
    app.get(
      '/',
      telling(() => {
        throw new Response('no', { status: 409 })
      })
    ),
  'a thrown status()': app =>
    app.get(
      '/',
      telling(() => {
        throw status(429)
      })
    ),
  'an error': app => app.get('/', telling(fail)),
  'an error after a wait': app =>
    app.get('/', async context => {
      await laterTurns()
      return telling(fail)(context)
    }),
  'an error that a hook answers': app =>
    app
      .onError(() => new Response('sorry', { status: 503 }))
      .get('/', telling(fail))
}

const inModule: Place = (app, plugin, fill) =>
  app.use(fill(new Elysia().use(plugin)))

const PLACES: [string, Place][] = [
  ['the app', (app, plugin) => app.use(plugin)],
  [
    'a setup plugin of the app',
    (app, plugin) => app.use(new Elysia().use(plugin))
  ],
  ['a module', inModule],
  [
    'group()',
    (app, plugin, fill) =>
      app.group('', group => fill(group.use(plugin)) as never)
  ],
  [
    'guard()',
    (app, plugin, fill) =>
      app.guard({}, guard => fill(guard.use(plugin)) as never)
  ]
]

const nowhere: Place = app => app
const withOther: Fill = app => app.get('/other', () => 'other')

describe.each([
  ['a module', true, inModule],
  ['a module of an app with aot: false', false, inModule],
  [
    'a module with a setup plugin',
    true,
    (app, plugin, fill) => inModule(app, new Elysia().use(plugin), fill)
  ]
] satisfies [string, boolean, Place][])(
  'a route of %s',
  (_own, aot, placeOwn) => {
    /** The lines of each ending, with another instance before or after it. */
    const linesNextTo = async (
      placeBefore: Place,
      placeAfter: Place
    ): Promise<Record<string, unknown>> => {
      const linesOf = async ([ending, routes]: [string, Fill]) => {
        const memory = createMemoryTransport()
        const plugin = () =>
          logixlysia({
            config: {
              requestId: true,
              transports: [memory],
              useTransportsOnly: true
            }
          })
        const first = placeBefore(new Elysia({ aot }), plugin(), withOther)
        const app = placeOwn(first, plugin(), routes)
        const { headers } = await placeAfter(app, plugin(), withOther).handle(
          ending === UNPARSED
            ? new Request('http://localhost/', {
                body: '{',
                headers: { 'content-type': 'application/json' },
                method: 'POST'
              })
            : new Request('http://localhost/')
        )
        await laterTurns()
        const lines = memory.records.map(
          ({ context, level, meta, requestId }) => ({
            hasId: requestId === headers.get('x-request-id'),
            level,
            status: meta?.status,
            user: context?.user
          })
        )
        return [ending, lines] as const
      }
      return Object.fromEntries(
        await Array.fromAsync(Object.entries(ENDINGS), linesOf)
      )
    }

    let alone: Record<string, unknown>
    beforeAll(async () => {
      alone = await linesNextTo(nowhere, nowhere)
    })

    test('has one line for each ending', () => {
      expect(Object.values(alone)).toEqual(
        Object.keys(ENDINGS).map(() => [expect.anything()])
      )
    })

    test.each(PLACES)(
      'has the same line with another instance after it in %s',
      async (_other, placeOther) => {
        expect(await linesNextTo(nowhere, placeOther)).toStrictEqual(alone)
      }
    )

    test.each(PLACES)(
      'has the same line with another instance before it in %s',
      async (_other, placeOther) => {
        expect(await linesNextTo(placeOther, nowhere)).toStrictEqual(alone)
      }
    )
  }
)
