import { afterAll, beforeAll, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { isElysia2 } from '../_helpers/elysia'
import { laterTurns } from '../_helpers/later-turns'
import { layouts } from '../_helpers/layouts'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

let dir = ''
const file = (name: string) => Bun.file(path.join(dir, name))

beforeAll(async () => {
  dir = await createTempDir()
  await writeFile(path.join(dir, 'file.txt'), '0123456789')
})

afterAll(async () => {
  await removeTempDir(dir)
})

type Hooks = (app: AnyElysia) => AnyElysia

/** What an app can keep in its context where Elysia puts an error. */
const fields: Record<string, Hooks> = {
  // As in `const { data, error } = await query()`.
  'the null of a derive': app => app.derive(() => ({ data: 1, error: null })),
  'the status helper': app => app.decorate('error', status),
  'words of its own': app => app.decorate('error', 'none')
}

const deny = () => status(401)

/** The hooks that can answer in the place of a handler. */
const guards: Record<string, Hooks> = {
  beforeHandle: app => app.onBeforeHandle(deny),
  derive: app => app.derive(deny),
  nothing: app => app,
  // Elysia 2 has no `resolve`.
  ...(!isElysia2 && { resolve: app => app.resolve(deny) })
}

const answers: Record<string, () => unknown> = {
  '/error': () => {
    throw new Error('boom')
  },
  '/missing-file': () => file('missing.txt'),
  '/part-of-a-file': () => file('file.txt').slice(0, 4),
  '/text': () => 'text'
}

/** Next to another header Elysia makes the answer of `/relay` anew. */
const addRoutes =
  (handle: (request: Request) => unknown): Hooks =>
  app => {
    app.get('/relay', ({ set }) => {
      set.headers['access-control-allow-origin'] = '*'
      return handle(new Request('http://localhost/text'))
    })
    for (const [url, answer] of Object.entries(answers)) {
      app.get(url, answer)
    }
    return app
  }

/** What the client of each route gets, and what the lines say about it. */
const outcomesOf = async (build: (typeof layouts)[number][1], hooks: Hooks) => {
  const memory = createMemoryTransport()
  const app: AnyElysia = build({
    before: bare => bare,
    plugin: () =>
      logixlysia({
        config: {
          requestId: true,
          transports: [memory],
          useTransportsOnly: true
        }
      }),
    routes: routed => addRoutes(request => app.handle(request))(hooks(routed))
  })
  app.listen(0)
  try {
    return await Array.fromAsync(
      ['/relay', ...Object.keys(answers)],
      async url => {
        memory.clear()
        // The test runner fails on the error Bun reports for a missing file.
        const send = url === '/missing-file' ? app.handle : fetch
        const response = await send(new Request(new URL(url, app.server?.url)))
        await laterTurns()
        const lines = memory.records.filter(record => record.path === url)
        return {
          client: response.status,
          isOwnId: lines.map(
            ({ requestId }) =>
              requestId === response.headers.get('x-request-id')
          ),
          lines: lines.map(({ error, level, message, status: code }) => ({
            code,
            error: error?.message,
            level,
            message
          })),
          url
        }
      }
    )
  } finally {
    await app.stop(true)
  }
}

test.each(
  layouts.flatMap(([layout, build]) =>
    Object.entries(fields).flatMap(([field, add]) =>
      Object.entries(guards).map(([hook, guard]) => ({
        add,
        build,
        field,
        guard,
        hook,
        layout
      }))
    )
  )
)(
  'an app has the same lines with $field in `context.error`: $hook answers, $layout',
  async ({ add, build, guard }) => {
    const expected = await outcomesOf(build, guard)
    expect(expected.map(({ lines }) => lines.length)).toEqual([1, 1, 1, 1, 1])
    expect(await outcomesOf(build, app => guard(add(app)))).toEqual(expected)
  }
)

test.each(layouts)(
  'the error that an app has in its context and then throws is on the line, %s',
  async (_layout, build) => {
    const failure = new Error('no connection')
    const memory = createMemoryTransport()
    const app = build({
      before: bare => bare,
      plugin: () =>
        logixlysia({
          config: { transports: [memory], useTransportsOnly: true }
        }),
      routes: routed =>
        routed
          .derive(() => ({ error: failure }))
          .get('/', ({ error }: { error?: Error }) => {
            throw error
          })
    })
    await app.handle(new Request('http://localhost/'))
    await laterTurns()

    expect(
      memory.records.map(({ message, status: code }) => ({ code, message }))
    ).toEqual([{ code: 500, message: 'no connection' }])
  }
)
