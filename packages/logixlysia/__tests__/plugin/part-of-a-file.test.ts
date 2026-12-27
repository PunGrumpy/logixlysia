import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Elysia, status } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { seededRandom } from '../_helpers/seeded'

const SIZE = 100

const IS_BUN_1_5 = Bun.semver.satisfies(Bun.version, '>=1.5.0')

type Handler = (set: { headers: object; status?: number | string }) => unknown
type Statuses = [client: number, line: number | undefined]

let dir = ''
const at = (name: string): string => path.join(dir, name)
const file = () => Bun.file(at('file.txt'))

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'logixlysia-part-'))
  await writeFile(at('file.txt'), 'x'.repeat(SIZE))
})

afterAll(async () => {
  await rm(dir, { force: true, recursive: true })
})

/** What the client got and what the line says, for one request to each route. */
const statusesOf = async (
  handlers: Handler[],
  init: RequestInit = {}
): Promise<Statuses[]> => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({ config: { transports: [memory], useTransportsOnly: true } })
    )
    .all('/:index', ({ params, set }) => handlers[Number(params.index)]?.(set))
    .listen(0)
  try {
    return await Promise.all(
      handlers.map(async (_handler, index): Promise<Statuses> => {
        const url = new URL(`/${index}`, app.server?.url)
        const response = await fetch(url, init)
        await response.body?.cancel()
        const line = await memory.waitFor(
          record => record.path === url.pathname
        )
        return [response.status, line.status]
      })
    )
  } finally {
    await app.stop(true)
  }
}

describe('the line of a returned file has the status the client got', () => {
  test.each<[string, Handler, number]>([
    ['the first bytes', () => file().slice(0, 20), 206],
    ['the bytes from one on', () => file().slice(50), 206],
    ['the last bytes', () => file().slice(-10), 206],
    ['bytes past the end', () => file().slice(10, SIZE * 2), 206],
    ['a part of a part', () => file().slice(10, 60).slice(0, 5), 206],
    ['a promise of a part', () => Promise.resolve(file().slice(0, 20)), 206],
    ['status(404, part)', () => status(404, file().slice(0, 20) as never), 206],
    [
      'a part with a range of its own',
      set => {
        set.headers = { 'content-range': `bytes 0-19/${SIZE}` }
        return file().slice(0, 20)
      },
      206
    ],
    ['the whole file', () => file(), 200],
    ['a part that is the whole file', () => file().slice(0, SIZE), 200],
    ['more than the whole file', () => file().slice(0, SIZE * 2), 200],
    ['a part of a Blob', () => new Blob(['in memory']).slice(0, 2), 200]
  ])('%s', async (_name, handler, code) => {
    expect(await statusesOf([handler])).toEqual([[code, code]])
  })

  test('more than the whole of a file named like an offset', async () => {
    await writeFile(at('log offset: 5.txt'), 'x'.repeat(SIZE))
    const named = Bun.file(at('log offset: 5.txt'))

    expect(await statusesOf([() => named.slice(0, SIZE * 2)])).toEqual([
      [200, 200]
    ])
  })

  // Bun 1.5 sends all of it with a 200, and the line says 206.
  test.skipIf(IS_BUN_1_5)(
    'a file that grew since its size was read',
    async () => {
      await writeFile(at('growing.txt'), 'x'.repeat(SIZE))
      const kept = Bun.file(at('growing.txt'))
      expect(kept.size).toBe(SIZE)
      await writeFile(at('growing.txt'), 'x'.repeat(SIZE + 1))

      expect(await statusesOf([() => kept])).toEqual([[206, 206]])
    }
  )

  test('no part of an empty file', async () => {
    await writeFile(at('empty.txt'), '')
    const [[client, line] = []] = await statusesOf([
      () => Bun.file(at('empty.txt')).slice(5, 10)
    ])

    // Bun 1.3 answers with a 204 for an empty file.
    expect(client).toBeOneOf([200, 204])
    expect(line).toBe(200)
  })

  // Before 1.5 Bun leaves the status of a HEAD alone.
  test.each<[string, Handler, number]>([
    ['the whole file', () => file(), 200],
    ['a part', () => file().slice(0, 20), IS_BUN_1_5 ? 206 : 200],
    ['a missing file', () => Bun.file(at('none')), IS_BUN_1_5 ? 404 : 200],
    ['a folder', () => Bun.file(dir), IS_BUN_1_5 ? 404 : 200]
  ])('HEAD of %s', async (_name, handler, code) => {
    expect(await statusesOf([handler], { method: 'HEAD' })).toEqual([
      [code, code]
    ])
  })

  // In batches: macOS refuses connections past a backlog of 128.
  test.each([0, 50, 100, 150])(
    'any part and any status from seed %i',
    async first => {
      const parts = Array.from({ length: 50 }, (_, index) => {
        const seed = first + index
        const random = seededRandom(seed)
        const start = random.pick([0, random.upTo(SIZE)])
        const end = random.pick([undefined, start + 1 + random.upTo(SIZE * 2)])
        const code = random.pick([undefined, 200, 201, 301, 404, 500])
        const sizeIsKnown = random.upTo(2) === 0
        return { code, end, seed, sizeIsKnown, start }
      })
      const statuses = await statusesOf(
        parts.map(({ code, end, sizeIsKnown, start }) => set => {
          const whole = file()
          if (sizeIsKnown) {
            expect(whole.size).toBe(SIZE)
          }
          if (code !== undefined) {
            set.status = code
          }
          return whole.slice(start, end)
        }),
        { redirect: 'manual' }
      )

      const faults = parts.flatMap((part, index) => {
        const [client, line] = statuses[index] as Statuses
        return client === line
          ? []
          : [`${JSON.stringify(part)}: the client got ${client}, line ${line}`]
      })
      expect(faults).toEqual([])
    }
  )
})
