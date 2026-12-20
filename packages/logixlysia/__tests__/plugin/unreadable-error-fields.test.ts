import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src/index'
import type { SinkErrorContext } from '../../src/interfaces'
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

/**
 * `replaced` tells whether Elysia failed to read the thrown value itself and
 * handed the hooks the error from that instead, as some 2.0 prereleases do.
 */
const throwAndRead = async (
  error: unknown
): Promise<{
  record: MemoryRecord | undefined
  replaced: boolean
  reported: unknown[]
}> => {
  let handed: unknown = error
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
    .onError(context => {
      handed = context.error
    })
    .get('/', () => {
      throw error
    })
  try {
    await app.handle(new Request('http://localhost/'))
  } catch {
    // Elysia itself rejects when it cannot read the thrown value.
  }
  return {
    record: transport.records[0],
    replaced: handed !== error,
    reported
  }
}

describe('a thrown error with a field that cannot be read', () => {
  test.each(['cause', 'fix', 'message', 'name', 'stack', 'why'])(
    'is still logged when reading %s throws',
    async field => {
      const error = Object.defineProperty(new Error('broken'), field, {
        get: refuse
      })
      const { record, replaced, reported } = await throwAndRead(error)

      expect(reported).toEqual([])
      expect(record?.level).toBe('ERROR')
      if (replaced) {
        expect(record?.error?.message).toBe('unreadable')
        return
      }
      expect(record?.error?.[field]).toBe(UNREADABLE)
      if (field !== 'message') {
        expect(record?.error?.message).toBe('broken')
      }
    }
  )

  test('is still logged when its cause is a revoked Proxy', async () => {
    const { record, reported } = await throwAndRead(
      new Error('broken', { cause: revokedProxy() })
    )

    expect(reported).toEqual([])
    expect(record?.error).toMatchObject({
      cause: UNREADABLE,
      message: 'broken'
    })
  })

  test('is still logged when nothing on it can be read', async () => {
    const { record, replaced, reported } = await throwAndRead(
      new Proxy(new Error('broken'), { getPrototypeOf: refuse })
    )

    expect(reported).toEqual([])
    expect(record?.level).toBe('ERROR')
    // It could be a validation error, whose message quotes what was submitted,
    // so it is logged as one and its own message is left out.
    expect(record?.error?.message).toBe(
      replaced ? 'unreadable' : 'Validation failed (request)'
    )
  })

  test('is still logged when it is a plain object', async () => {
    const { record, reported } = await throwAndRead(
      Object.defineProperty({ kept: 1 }, 'detail', {
        enumerable: true,
        get: refuse
      })
    )

    expect(reported).toEqual([])
    expect(record?.error).toMatchObject({ detail: UNREADABLE, kept: 1 })
  })
})
