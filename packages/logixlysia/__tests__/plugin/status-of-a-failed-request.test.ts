import { describe, expect, test } from 'bun:test'
import { Elysia, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { isElysia2 } from '../_helpers/elysia'
import { laterTurns } from '../_helpers/later-turns'
import { layouts } from '../_helpers/layouts'

const same = (app: AnyElysia): AnyElysia => app

const HOOKS: Record<string, (app: AnyElysia) => AnyElysia> = {
  answers: app => app.onError(() => 'handled'),
  'answers with a 200': app =>
    app.onError(({ set }) => {
      set.status = 200
      return 'handled'
    }),
  'answers with a 303': app =>
    app.onError(({ set }) => {
      set.status = 303
      return 'handled'
    }),
  'answers with a 404': app =>
    app.onError(({ set }) => {
      set.status = 404
      return 'handled'
    }),
  'is not there': same,
  'sets a 200 and does not answer': app =>
    app.onError(({ set }) => {
      set.status = 200
    })
}

const ENDINGS: Record<string, () => never> = {
  'a thrown status()': () => {
    throw status(418, 'tea')
  },
  'an error': () => {
    throw new Error('boom')
  }
}

const statusesOf = async (
  build: (plugin: () => AnyElysia) => AnyElysia
): Promise<{ client: number; lines: unknown[] }> => {
  const memory = createMemoryTransport()
  const plugin = logixlysia({
    config: { transports: [memory], useTransportsOnly: true }
  })
  const response = await build(() => plugin).handle(
    new Request('http://localhost/')
  )
  await response.text()
  await laterTurns()
  return {
    client: response.status,
    lines: memory.records.map(record => record.status)
  }
}

describe.each(layouts)('the line of a failed request: %s', (_name, layout) => {
  describe.each(Object.entries(ENDINGS))('%s', (_ending, fail) => {
    const routes = (app: AnyElysia): AnyElysia => app.get('/', fail)

    test.each(Object.entries(HOOKS))(
      'has the status of the answer when an onError hook %s',
      async (_hook, add) => {
        const early = await statusesOf(plugin =>
          layout({ before: add, plugin, routes })
        )
        const late = await statusesOf(plugin =>
          layout({ before: same, plugin, routes: app => routes(add(app)) })
        )

        expect(early.lines).toStrictEqual([early.client])
        expect(late.lines).toStrictEqual([late.client])
      }
    )
  })
})

const wait = async (): Promise<void> => {
  await laterTurns()
  await laterTurns()
}

describe.each(layouts)('an onError hook that waits: %s', (_name, layout) => {
  test.each(Object.entries(ENDINGS))(
    'leaves one line for %s',
    async (_ending, fail) => {
      const { lines } = await statusesOf(plugin =>
        layout({
          before: same,
          plugin,
          routes: app => app.onError(wait).get('/', fail)
        })
      )

      expect(lines).toHaveLength(1)
    }
  )
})

// Elysia 1.x sets the status after the last error hook there, and the line does
// not wait for a hook that takes its time.
describe.skipIf(isElysia2)('an onError hook that waits with aot: false', () => {
  test.each([
    [
      'before',
      (app, plugin, fail) => app.onError(wait).use(plugin()).get('/', fail)
    ],
    [
      'after',
      (app, plugin, fail) => app.use(plugin()).onError(wait).get('/', fail)
    ]
  ] satisfies [
    string,
    (app: AnyElysia, plugin: () => AnyElysia, fail: () => never) => AnyElysia
  ][])('leaves the line a 500: %s the plugin', async (_place, build) => {
    const statuses = await Promise.all(
      Object.values(ENDINGS).map(fail =>
        statusesOf(plugin => build(new Elysia({ aot: false }), plugin, fail))
      )
    )

    expect(statuses).toStrictEqual([
      { client: 500, lines: [500] },
      { client: 500, lines: [500] }
    ])
  })
})
