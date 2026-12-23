import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Elysia, file } from 'elysia'
import type { AnyElysia, Context } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const TEXT = '{"n":1}\n{"n":2}\n{"secret":3}\n'
const LARGE = 'x'.repeat(300_000)

let dir = ''

const storedFile = (): string => path.join(dir, 'data')

type Stored = Blob | string | Uint8Array<ArrayBuffer>

const STORED: Record<string, () => Stored> = {
  'a Blob': () => new Blob([TEXT]),
  'a file': () => Bun.file(storedFile()),
  'a large string': () => LARGE,
  'a slice of a Blob': () => new Blob([TEXT]).slice(8, 16),
  'a slice of a file': () => Bun.file(storedFile()).slice(8, 16),
  'a string': () => TEXT,
  'large bytes': () => new TextEncoder().encode(LARGE)
}

const LIVE_HEADERS: [name: string, value: string][] = [
  ['content-type', 'application/x-ndjson'],
  ['content-type', 'text/event-stream'],
  ['x-vercel-ai-ui-message-stream', 'v1']
]

type Handler = (context: Context) => unknown

/** Every stored body under every live header, in both ways to set a header. */
const HANDLERS = LIVE_HEADERS.flatMap(([name, value]): [string, Handler][] => {
  const withSetHeaders =
    (open: () => unknown): Handler =>
    ({ set }) => {
      set.headers[name] = value
      return open()
    }
  return [
    ...Object.entries(STORED).flatMap(([body, open]): [string, Handler][] => [
      [
        `${body} in a Response, ${name}: ${value}`,
        () => new Response(open(), { headers: { [name]: value } })
      ],
      [`${body} with set.headers, ${name}: ${value}`, withSetHeaders(open)]
    ]),
    [
      `Elysia's file() with set.headers, ${name}: ${value}`,
      withSetHeaders(() => file(storedFile()))
    ]
  ]
})

const RANGES = ['', 'bytes=0-7', 'bytes=8-', 'bytes=-5', 'bytes=99-']

const REQUESTS = ['GET', 'HEAD'].flatMap(method =>
  RANGES.map(range => ({ method, range }))
)

const routes = new Elysia()
for (const [index, [, handler]] of HANDLERS.entries()) {
  routes.get(`/${index}`, handler)
}

beforeAll(async () => {
  dir = await createTempDir()
  await writeFile(storedFile(), TEXT)
})

afterAll(async () => {
  await removeTempDir(dir)
})

/** What a client gets from `route` for every method and range. */
const answersOf = (app: Pick<Elysia, 'server'>, route: string) =>
  Promise.all(
    REQUESTS.map(async ({ method, range }) => {
      const response = await fetch(new URL(route, app.server?.url), {
        headers: range ? { range } : {},
        method
      })
      const { date: _date, ...headers } = Object.fromEntries(response.headers)
      const body = await response.text()
      return {
        body: body === LARGE ? 'all of the large body' : body,
        headers,
        request: `${method} ${range}`,
        status: response.status
      }
    })
  )

// Elysia builds a new `Response` when `set.headers` holds a header.
describe.each<[string, (app: AnyElysia) => AnyElysia]>([
  ['no other header', app => app],
  [
    'a header from a hook',
    app =>
      app.onAfterHandle(({ set }) => {
        set.headers['x-frame-options'] = 'DENY'
      })
  ]
])('with %s', (_headers, withHeaders) => {
  const memory = createMemoryTransport()
  const bare = withHeaders(new Elysia()).use(routes).listen(0)
  const logged = withHeaders(
    new Elysia().use(
      logixlysia({ config: { transports: [memory], useTransportsOnly: true } })
    )
  )
    .use(routes)
    .listen(0)

  afterAll(() => Promise.all([bare.stop(true), logged.stop(true)]))

  test.each(
    HANDLERS.map(([name], index): [string, string] => [name, `${index}`])
  )(
    'the client gets the answer it gets without the plugin: %s',
    async (_name, route) => {
      memory.clear()

      expect(await answersOf(logged, route)).toEqual(
        await answersOf(bare, route)
      )
      expect(memory.records).toHaveLength(REQUESTS.length)
    }
  )
})
