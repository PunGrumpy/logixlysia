import { describe, expect, test } from 'bun:test'
import { Elysia, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { isElysia2 } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'
import { seededRandom } from '../_helpers/seeded'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

const headersObjects: [string, () => object][] = [
  ['a plain object', () => ({ 'x-frame-options': 'DENY' })],
  ['a frozen object', () => Object.freeze({ 'x-frame-options': 'DENY' })],
  [
    'an object without a prototype',
    () => Object.assign(Object.create(null), { 'x-frame-options': 'DENY' })
  ],
  ['a Headers instance', () => new Headers({ 'x-frame-options': 'DENY' })]
]

/** The status each route answers. Every request but a quiet one gets a line. */
const ROUTES = {
  '/assigns': 200,
  '/fails': 500,
  '/forwards': 200,
  '/gone': 410,
  '/ok': 200,
  '/quiet': 200
}
type Path = keyof typeof ROUTES
const PATHS = Object.keys(ROUTES) as Path[]

const memoryPlugin = () => {
  const memory = createMemoryTransport()
  const plugin = () =>
    logixlysia({
      config: {
        requestId: true,
        transports: [memory],
        useTransportsOnly: true
      }
    })
  return { memory, plugin }
}

/** A hook that assigns the same headers object from every request. */
const assigning =
  (headers: object) =>
  (app: AnyElysia): AnyElysia =>
    app.onRequest(({ set }) => {
      set.headers = headers
    })

/**
 * Sends batches of requests to an app in each layout with each headers object,
 * the requests of a batch at once, and returns what is wrong with their
 * answers and their lines.
 */
const faultsOf = async (
  batchesOf: (seed: number) => Path[][]
): Promise<string[]> => {
  const runs = layouts.flatMap(([layout, build], row) =>
    headersObjects.map(async ([name, create], column) => {
      const before = assigning(create())
      const { memory, plugin } = memoryPlugin()
      const inner = before(new Elysia())
        .use(plugin())
        .get('/forwards', ({ log }) => {
          log.discard()
          return 'inner'
        })
      const app = build({
        before,
        plugin,
        routes: module =>
          module
            .get('/ok', async () => {
              await sleep(1)
              return 'ok'
            })
            .get('/quiet', async ({ log }) => {
              await sleep(1)
              log.discard()
              return 'quiet'
            })
            .get('/assigns', ({ set }) => {
              set.headers = { 'x-frame-options': 'DENY' }
              return 'assigned'
            })
            .get('/gone', () => status(410, 'gone'))
            .get('/fails', () => {
              throw new Error('boom')
            })
            .get('/forwards', ({ request }) => inner.handle(request))
      })

      const answers: string[] = []
      const wanted: string[] = []
      const send = async (path: Path): Promise<void> => {
        const id = `r${wanted.length}`
        wanted.push(`${path} ${ROUTES[path]} ${id}`)
        const { headers, status: code } = await app.handle(
          new Request(`http://localhost${path}`, {
            headers: { 'x-request-id': id }
          })
        )
        const answer = `${path} ${code} ${headers.get('x-request-id')}`
        answers.push(
          headers.get('x-frame-options') === 'DENY'
            ? answer
            : `${answer} without the header of the app`
        )
      }
      const batches = batchesOf(row * headersObjects.length + column)
      // `fromAsync` sends a batch after the answers to the last.
      await Array.fromAsync(batches, batch => Promise.all(batch.map(send)))

      const wantedLines = wanted.filter(line => !line.startsWith('/quiet'))
      await waitFor(() => memory.records.length >= wantedLines.length)
      await sleep(20)
      const lines = memory.records.map(
        record => `${record.path} ${record.status} ${record.requestId}`
      )
      const pairs = [
        ['answers', answers, wanted],
        ['lines', lines, wantedLines]
      ] as const
      return pairs
        .map(([part, seen, right]) => [
          part,
          seen.toSorted().join(', '),
          right.toSorted().join(', ')
        ])
        .filter(([, seen, right]) => seen !== right)
        .map(
          ([part, seen, right]) =>
            `${layout}, ${name}: ${part} are "${seen}", not "${right}"`
        )
    })
  )
  const faults = await Promise.all(runs)
  return faults.flat()
}

describe('one headers object assigned from every request before the plugin', () => {
  test.each<[string, Path[][]]>([
    ['discarded', [['/quiet'], ['/ok']]],
    ['forwarded and discarded there', [['/forwards'], ['/ok']]],
    ['still open', [['/ok', '/ok']]]
  ])(
    'a request that is %s changes no other line or id',
    async (_case, batches) => {
      expect(await faultsOf(() => batches)).toEqual([])
    }
  )

  test('each request keeps its own line and id (seeded)', async () => {
    const faults = await faultsOf(seed => {
      const { pick, upTo } = seededRandom(seed)
      return Array.from({ length: 6 }, () =>
        Array.from({ length: 1 + upTo(4) }, () => pick(PATHS))
      )
    })
    expect(faults).toEqual([])
  })

  test('a request to a later module takes no line from the first one', async () => {
    const { memory, plugin } = memoryPlugin()
    const app = assigning({ 'x-frame-options': 'DENY' })(new Elysia())
      .use(new Elysia().use(plugin()).get('/users', () => 'users'))
      .use(new Elysia().use(plugin()).get('/orders', () => 'orders'))

    await app.handle(new Request('http://localhost/orders'))
    await app.handle(new Request('http://localhost/users'))
    await waitFor(() => memory.records.length >= 2)

    expect(memory.records.map(({ path }) => path)).toEqual([
      '/orders',
      '/users'
    ])
  })
})

// Elysia does not see an id that is alone in the object. `/adds` shows it.
test.each(
  layouts.flatMap(([layout, build]) =>
    ['/waits', '/adds'].map(path => [layout, path, build] as const)
  )
)(
  'requests that share an empty headers object keep their own ids (%s, %s)',
  async (_layout, path, build) => {
    const { memory, plugin } = memoryPlugin()
    const reached = Promise.withResolvers<boolean>()
    const held = Promise.withResolvers<boolean>()
    const hold = async () => {
      reached.resolve(true)
      await held.promise
    }
    const app = build({
      before: assigning({}),
      plugin,
      routes: module =>
        module
          .onAfterHandle(async ({ request }) => {
            if (request.url.endsWith('/adds')) {
              await hold()
            }
          })
          .get('/ok', () => 'ok')
          .get('/waits', async () => {
            await hold()
            return 'ok'
          })
          .get('/adds', ({ set }) => {
            set.headers['x-frame-options'] = 'DENY'
            return 'ok'
          })
    })
    const send = async (target: string, id: string) => {
      const { headers } = await app.handle(
        new Request(`http://localhost${target}`, {
          headers: { 'x-request-id': id }
        })
      )
      return headers.get('x-request-id')
    }

    const first = send(path, 'a')
    await reached.promise
    const second = await send('/ok', 'b')
    held.resolve(true)
    const ids = [await first, second, await send('/ok', 'c')]
    await waitFor(() => memory.records.length >= ids.length)

    expect(ids).toEqual(['a', 'b', 'c'])
    expect(
      memory.records.map(({ requestId }) => requestId ?? '').toSorted()
    ).toEqual(['a', 'b', 'c'])
  }
)

test.each(
  layouts.flatMap(([layout, build]) =>
    [{}, { 'X-Request-Id': 'from-the-app' }].map(
      own => [layout, own, build] as const
    )
  )
)(
  'a header added later through the object a hook kept reaches the client (%s, %j)',
  async (_layout, own, build) => {
    const kept = new WeakMap<Request, Record<string, string | number>>()
    const { memory, plugin } = memoryPlugin()
    const app = build({
      before: root =>
        root.onRequest(({ request, set }) => {
          Object.assign(set.headers, { 'x-frame-options': 'DENY', ...own })
          kept.set(request, set.headers)
        }),
      plugin,
      routes: module =>
        module.get('/', ({ request }) => {
          Object.assign(kept.get(request) ?? {}, {
            'server-timing': 'db;dur=1'
          })
          return 'ok'
        })
    })

    const { headers } = await app.handle(new Request('http://localhost/'))
    const line = await memory.waitFor(({ status: code }) => code === 200)

    expect(headers.get('x-frame-options')).toBe('DENY')
    expect(headers.get('server-timing')).toBe('db;dur=1')
    expect(headers.get('x-request-id')).toBe(line.requestId ?? '')
  }
)

test.each(layouts)(
  'a handler can add a header next to those that every request shares (%s)',
  async (_layout, build) => {
    const { plugin } = memoryPlugin()
    const app = build({
      before: assigning({ 'x-frame-options': 'DENY' }),
      plugin,
      routes: module =>
        module.get('/:row', ({ params, set }) => {
          set.headers['server-timing'] = `db;desc=${params.row}`
          return 'ok'
        })
    })

    const timings = await Array.fromAsync(['a', 'b', 'c'], async row => {
      const { headers } = await app.handle(
        new Request(`http://localhost/${row}`)
      )
      return headers.get('server-timing')
    })

    expect(timings).toEqual(['db;desc=a', 'db;desc=b', 'db;desc=c'])
  }
)

test.each(layouts)(
  'a handler can assign the object that requests share, or a copy (%s)',
  async (_layout, build) => {
    const shared = { 'x-frame-options': 'DENY' }
    const { plugin } = memoryPlugin()
    const app = build({
      before: root =>
        root.onRequest(({ request, set }) => {
          if (!request.url.endsWith('/late')) {
            set.headers = shared
          }
        }),
      plugin,
      routes: module =>
        module
          .get('/copy', ({ set }) => {
            set.headers = { ...shared, 'cache-control': 'no-store' }
            return 'ok'
          })
          .get('/late', ({ set }) => {
            set.headers = shared
            return 'ok'
          })
    })

    const ids = await Array.fromAsync(
      [
        ['/copy', 'a'],
        ['/copy', 'b'],
        ['/late', 'c'],
        ['/copy', 'd']
      ],
      async ([path, id]) => {
        const { headers } = await app.handle(
          new Request(`http://localhost${path}`, {
            headers: { 'x-request-id': id ?? '' }
          })
        )
        return `${headers.get('x-request-id')} ${headers.get('x-frame-options')}`
      }
    )

    expect(ids).toEqual(['a DENY', 'b DENY', 'c DENY', 'd DENY'])
  }
)

// On Elysia 1.x no wrap of the plugin sees the answers of the others.
const wrapped = layouts.filter(
  ([layout]) => isElysia2 || !['aot: false', 'group', 'guard'].includes(layout)
)

test.each(wrapped)(
  'a Response built from the object that requests share has its own id (%s)',
  async (_layout, build) => {
    const shared = { 'x-frame-options': 'DENY' }
    const { plugin } = memoryPlugin()
    const app = build({
      before: assigning(shared),
      plugin,
      routes: module =>
        module
          .get('/returned', () => new Response('ok', { headers: shared }))
          .get('/thrown', () => {
            throw new Response('ok', { headers: shared })
          })
          .get(
            '/own',
            () => new Response('ok', { headers: { 'x-request-id': 'mine' } })
          )
    })

    const ids = await Array.fromAsync(
      ['returned', 'thrown', 'returned', 'thrown', 'own'],
      async (path, index) => {
        const { headers } = await app.handle(
          new Request(`http://localhost/${path}`, {
            headers: { 'x-request-id': `id-${index}` }
          })
        )
        return headers.get('x-request-id')
      }
    )

    expect(ids).toEqual(['id-0', 'id-1', 'id-2', 'id-3', 'mine'])
  }
)

test.each([{}, { aot: false }])(
  'modules that name the id differently leave none of an earlier request (%j)',
  async options => {
    const shared = { 'x-frame-options': 'DENY' }
    const moduleWith = (header: string): AnyElysia =>
      new Elysia()
        .use(
          logixlysia({
            config: {
              requestId: { header },
              transports: [createMemoryTransport()],
              useTransportsOnly: true
            }
          })
        )
        .get(`/${header}`, () => 'ok')
        .get(`/${header}/copy`, ({ set }) => {
          set.headers = { ...shared, 'cache-control': 'no-store' }
          return 'ok'
        })
    const app = assigning(shared)(new Elysia(options))
      .use(moduleWith('x-first'))
      .use(moduleWith('x-second'))

    const ids = await Array.fromAsync(
      [
        ['x-second', 'a'],
        ['x-first', 'b'],
        ['x-second/copy', 'c'],
        ['x-second', 'a']
      ],
      async ([path, first], index) => {
        const { headers } = await app.handle(
          new Request(`http://localhost/${path}`, {
            headers: { 'x-first': first ?? '', 'x-second': `${index}` }
          })
        )
        return [headers.get('x-first'), headers.get('x-second')]
      }
    )

    expect(ids).toEqual([
      ['a', '0'],
      ['b', null],
      ['c', '2'],
      ['a', '3']
    ])
  }
)
