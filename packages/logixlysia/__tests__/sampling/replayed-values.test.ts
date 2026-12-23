import { describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src/index'
import type { LogixlysiaConfig, SinkErrorContext } from '../../src/interfaces'
import type { MemoryRecord } from '../../src/testing'
import { createMemoryTransport } from '../../src/testing'
import { seededRandom } from '../_helpers/seeded'

const UNREADABLE = '[Unserializable]'

const refuse = (): never => {
  throw new Error('unreadable')
}

const revokedProxy = (): object => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}

class Codes extends Array<unknown> {
  toJSON(): string {
    return `[${this.length} hidden]`
  }
}

const hide = (value: object): object =>
  Object.defineProperty(value, 'toJSON', { value: () => '[hidden]' })

const logOnce = async (
  config: LogixlysiaConfig,
  fields: Record<string, unknown>,
  afterLog: () => void = () => {}
): Promise<{ record: MemoryRecord | undefined; reported: unknown[] }> => {
  const transport = createMemoryTransport()
  const reported: SinkErrorContext[] = []
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          onError: context => reported.push(context),
          showStartupMessage: false,
          transports: [transport],
          useTransportsOnly: true,
          ...config
        }
      })
    )
    .get('/', ({ request, store }) => {
      store.logger.info(request, 'note', fields)
      afterLog()
      return 'ok'
    })
  const response = await app.handle(new Request('http://localhost/'))
  await response.text()
  return {
    record: transport.find(({ message }) => message === 'note'),
    reported
  }
}

const configs: { config: LogixlysiaConfig; label: string }[] = [
  { config: {}, label: 'written at once' },
  {
    config: { sampling: { head: { INFO: 0 }, tail: { status: 200 } } },
    label: 'replayed by tail sampling'
  }
]

describe.each(configs)('a line $label', ({ config }) => {
  test('keeps a date as it was logged', async () => {
    const at = new Date(0)
    const { record } = await logOnce(config, { at, nested: [at] }, () => {
      at.setUTCFullYear(2099)
    })

    expect(record?.context).toEqual({
      at: '1970-01-01T00:00:00.000Z',
      nested: ['1970-01-01T00:00:00.000Z']
    })
  })

  test('keeps a map and a set as they were logged', async () => {
    const items = { count: 1 }
    const map = new Map([['items', items]])
    const set = new Set(['first'])
    const { record } = await logOnce(config, { map, set }, () => {
      items.count = 2
      map.set('late', items)
      set.add('late')
    })

    expect(record?.context).toEqual({
      map: { items: { count: 1 } },
      set: ['first']
    })
  })

  test('keeps the rest of a map and a set that hold a revoked Proxy', async () => {
    const { record } = await logOnce(config, {
      map: new Map<string, unknown>([
        ['ok', 1],
        ['bad', revokedProxy()]
      ]),
      set: new Set([1, revokedProxy()])
    })

    expect(record?.context).toEqual({
      map: { bad: UNREADABLE, ok: 1 },
      set: [1, UNREADABLE]
    })
  })

  test('survives a revoked Proxy and a getter that throws', async () => {
    const { record, reported } = await logOnce(config, {
      getter: Object.defineProperty({}, 'value', {
        enumerable: true,
        get: refuse
      }),
      kept: 1,
      proxy: revokedProxy()
    })

    expect(reported).toEqual([])
    expect(record?.context).toEqual({
      getter: { value: UNREADABLE },
      kept: 1,
      proxy: UNREADABLE
    })
  })

  test('keeps each unreadable member of a set', async () => {
    const { record } = await logOnce(config, {
      set: new Set([revokedProxy(), 1, revokedProxy()])
    })

    expect(record?.context).toEqual({ set: [UNREADABLE, 1, UNREADABLE] })
  })

  test('marks a value that cannot be listed wherever it is referenced', async () => {
    const unlisted = new Proxy({}, { ownKeys: refuse })
    const { record } = await logOnce(config, {
      left: unlisted,
      right: unlisted
    })

    expect(record?.context).toEqual({ left: UNREADABLE, right: UNREADABLE })
  })

  test('writes an array or an object the way its toJSON does', async () => {
    const { record } = await logOnce(config, {
      codes: Codes.from(['1111', '2222']),
      list: Object.assign(['1111'], { toJSON: () => '[own]' }),
      user: hide({ pin: '1234' })
    })

    expect(record?.context).toEqual({
      codes: '[2 hidden]',
      list: '[own]',
      user: '[hidden]'
    })
  })

  test('keeps query rows and a toJSON field as they were logged', async () => {
    const sql = new SQL('sqlite://:memory:')
    // A subclass of Array that has no `toJSON`.
    const rows = await sql`SELECT 'ann' AS name`
    await sql.close()
    const total = {
      count: 1,
      toJSON(): string {
        return `${this.count} row`
      }
    }
    const { record } = await logOnce(config, { rows, total }, () => {
      rows[0].name = 'late'
      rows.push({ name: 'later' })
      total.count = 2
    })

    expect(record?.context).toEqual({
      rows: [{ name: 'ann' }],
      total: '1 row'
    })
  })
})

const LEAVES = ['text', 7n, null, new Date(0), new Error('boom')]

const WRAPPERS: ((item: unknown) => unknown)[] = [
  item => [item],
  item => ({ item }),
  item => new Map([['item', item]]),
  item => new Set([item]),
  item => Codes.from([item]),
  item => hide([item]),
  item => hide({ item }),
  item => ({ item, toJSON: () => [item] })
]

const nestedValue = (seed: number): unknown => {
  const { pick, upTo } = seededRandom(seed)
  let value: unknown = pick(LEAVES)
  for (let depth = upTo(5); depth > 0; depth -= 1) {
    value = pick(WRAPPERS)(value)
  }
  return value
}

const SEEDS = Array.from({ length: 200 }, (_, seed) => seed)

test('a replayed line reads as the line written at once', async () => {
  const [atOnce, replayed] = await Promise.all(
    configs.map(async ({ config }) => {
      const { record } = await logOnce(
        config,
        Object.fromEntries(SEEDS.map(seed => [seed, nestedValue(seed)]))
      )
      return SEEDS.map(seed => JSON.stringify(record?.context[seed]))
    })
  )

  expect(atOnce).not.toContain(undefined)
  expect(SEEDS.filter(seed => atOnce?.[seed] !== replayed?.[seed])).toEqual([])
})
