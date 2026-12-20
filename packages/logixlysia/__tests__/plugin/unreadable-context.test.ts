import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src/index'
import type {
  RequestScopedLogger,
  SinkErrorContext
} from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'

const UNREADABLE = '[Unserializable]'

const revokedProxy = (): Record<string, unknown> => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}

const withGetter = (): Record<string, unknown> =>
  Object.defineProperty({ kept: 1 }, 'field', {
    enumerable: true,
    get: () => {
      throw new Error('unreadable')
    }
  })

const handleWith = async (use: (log: RequestScopedLogger) => void) => {
  const transport = createMemoryTransport()
  const reported: SinkErrorContext[] = []
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          onError: context => reported.push(context),
          showStartupMessage: false,
          transports: [transport],
          useTransportsOnly: true
        }
      })
    )
    .get('/', ({ log }) => {
      use(log)
      return 'ok'
    })
  const response = await app.handle(new Request('http://localhost/'))
  expect(await response.text()).toBe('ok')
  expect(reported).toEqual([])
  return transport
}

describe('mergeContext with a value that cannot be read', () => {
  test('replaces a field already set', async () => {
    const transport = await handleWith(log => {
      log.mergeContext({ user: { id: 1 } })
      log.mergeContext({ kept: 1, user: revokedProxy() })
    })

    expect(transport.last()?.context).toEqual({ kept: 1, user: UNREADABLE })
  })

  test('gives way to a readable value merged later', async () => {
    const transport = await handleWith(log => {
      log.mergeContext({
        nested: { user: revokedProxy() },
        user: revokedProxy()
      })
      log.mergeContext({ nested: { user: { id: 2 } }, user: { id: 1 } })
    })

    expect(transport.last()?.context).toEqual({
      nested: { user: { id: 2 } },
      user: { id: 1 }
    })
  })

  test('keeps the fields beside a getter that throws', async () => {
    const transport = await handleWith(log => log.mergeContext(withGetter()))

    expect(transport.last()?.context).toEqual({ field: UNREADABLE, kept: 1 })
  })

  test('ignores a bag that cannot be read at all', async () => {
    const transport = await handleWith(log => {
      log.mergeContext({ kept: 1 })
      log.mergeContext(revokedProxy())
    })

    expect(transport.last()?.context).toEqual({ kept: 1 })
  })
})

describe('a line whose own context holds a value that cannot be read', () => {
  test.each([
    {
      context: () => ({ user: revokedProxy() }),
      expected: { user: UNREADABLE },
      label: 'over a field already set'
    },
    {
      context: withGetter,
      expected: { field: UNREADABLE, kept: 1, user: { id: 1 } },
      label: 'through a getter that throws'
    }
  ])('is still written ($label)', async ({ context, expected }) => {
    const transport = await handleWith(log => {
      log.mergeContext({ user: { id: 1 } })
      log.info('note', context())
    })

    const note = transport.find(({ message }) => message === 'note')
    expect(note?.context).toEqual(expected)
  })
})

test.each([
  {
    expected: 'Validation failed (request)',
    label: 'a revoked Proxy',
    value: revokedProxy
  },
  {
    expected: UNREADABLE,
    label: 'an array without text',
    value: () => [Object.create(null)]
  }
])(
  'log.error($label) writes a line and does not throw',
  async ({ expected, value }) => {
    const transport = await handleWith(log => log.error(value()))

    expect(transport.records[0]?.level).toBe('ERROR')
    expect(transport.records[0]?.error?.message).toBe(expected)
  }
)
