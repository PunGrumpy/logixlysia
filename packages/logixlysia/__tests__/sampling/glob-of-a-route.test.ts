import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'
import { seededRandom } from '../_helpers/seeded'

type Config = NonNullable<Options['config']>

/** Text that a URL holds in another form than a route does. */
const PARTS = [
  '\u212A',
  'é',
  'ü',
  'สุขภาพ',
  '日本',
  '😀',
  ' ',
  '{',
  '}',
  '"',
  '<',
  '% '
]

/** `/v1/caf日本 x`: a route that holds at least one of `PARTS`. */
const routeOf = (seed: number): string => {
  const { pick, upTo } = seededRandom(seed)
  const segment = (): string =>
    Array.from({ length: 1 + upTo(4) }, () => pick(['a', 'b1', ...PARTS])).join(
      ''
    )
  return `/v1/x${segment()}${pick(PARTS)}x/${segment()}x`
}

const HEAD = { INFO: 0 }

/** How many lines a client's request to `route` writes. */
const logged = async (config: Config, route: string): Promise<number> => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: { ...config, transports: [memory], useTransportsOnly: true }
      })
    )
    .get(route, () => 'ok')
  const response = await app.handle(
    new Request(`http://localhost${encodeURI(route)}`)
  )
  expect({ route, status: response.status }).toEqual({ route, status: 200 })
  return memory.records.length
}

const routes = Array.from({ length: 40 }, (_, seed) => routeOf(seed))

describe('a glob written as the route is written', () => {
  test.each(
    routes.flatMap(route => [
      [route, route],
      [`${route.slice(0, route.lastIndexOf('/'))}/**`, route]
    ])
  )('%j matches the requests to %j', async (glob, route) => {
    const lines = await Promise.all([
      logged({ logFilter: { exclude: [glob] } }, route),
      logged({ logFilter: { accessLine: { exclude: [glob] } } }, route),
      logged({ logFilter: { include: [glob] } }, route),
      logged({ sampling: { head: HEAD, tail: { paths: [glob] } } }, route)
    ])
    expect(lines).toEqual([0, 0, 1, 1])
  })

  test('matches no other route', async () => {
    const config = { logFilter: { exclude: ['/café', '/my files/*'] } }
    expect(await logged(config, '/cafe')).toBe(1)
    expect(await logged(config, '/cafés')).toBe(1)
    expect(await logged(config, '/my files')).toBe(1)
  })

  test('still matches when it is written as the URL has it', async () => {
    const config = { logFilter: { exclude: ['/caf%C3%A9'] } }
    expect(await logged(config, '/café')).toBe(0)
  })

  test('matches a job by the name it was given', async () => {
    const memory = createMemoryTransport()
    const { runJob } = logixlysia({
      config: {
        sampling: { head: { INFO: 0 }, tail: { paths: ['/สินค้า/*'] } },
        transports: [memory],
        useTransportsOnly: true
      }
    })
    await runJob('สินค้า/sync', () => {})
    await runJob('other/sync', () => {})
    expect(memory.records).toHaveLength(1)
  })
})

const warningsOf = (config: Config): unknown[] => {
  const { restore, spies } = spyConsole(['warn'])
  try {
    logixlysia({ config })
    return spies.warn.mock.calls.flat()
  } finally {
    restore()
  }
}

describe('a glob that matches no path', () => {
  test.each<[string, (glob: string) => Config]>([
    [
      'logFilter config — include',
      glob => ({ logFilter: { include: [glob] } })
    ],
    [
      'logFilter config — exclude',
      glob => ({ logFilter: { exclude: [glob] } })
    ],
    [
      'logFilter config — accessLine.exclude',
      glob => ({ logFilter: { accessLine: { exclude: [glob] } } })
    ],
    [
      'sampling config — tail.paths',
      glob => ({ sampling: { head: HEAD, tail: { paths: [glob] } } })
    ]
  ])('is named at startup in %s', (name, build) => {
    expect(warningsOf(build('health'))).toEqual([
      `logixlysia: ${name}: 'health' matches nothing, because a path starts with '/'; use '/health'`
    ])
    for (const glob of ['/health', '*/health', '**', '?health']) {
      expect(warningsOf(build(glob))).toEqual([])
    }
  })
})
