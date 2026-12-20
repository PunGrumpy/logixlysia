import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src/index'
import type { LogixlysiaConfig, SinkErrorContext } from '../../src/interfaces'
import type { MemoryRecord } from '../../src/testing'
import { createMemoryTransport } from '../../src/testing'

const UNREADABLE = '[Unserializable]'

const refuse = (): never => {
  throw new Error('unreadable')
}

const revokedProxy = (): object => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}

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
})
