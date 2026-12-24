import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { SinkErrorContext } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { layouts } from '../_helpers/layouts'

const ESCAPE = '\u001B'

const capturedText = (
  spies: ReturnType<typeof spyConsole>['spies']
): string[] =>
  Object.values(spies).flatMap(spy =>
    spy.mock.calls.map(call => String(call[0]))
  )

describe('logging never fails a request', () => {
  test('an object body thrown with status() in onRequest still answers 401', async () => {
    const { restore } = spyConsole()
    try {
      const app = new Elysia()
        .use(logixlysia())
        .onRequest(({ status }) => {
          throw status(401, { error: 'unauthorized' })
        })
        .get('/x', () => 'x')

      const res = await app.handle(new Request('http://localhost/x'))

      expect(res.status).toBe(401)
    } finally {
      restore()
    }
  })

  test.each(layouts)(
    'options from `isProduction && { … }` keep every default, %s',
    async (_layout, build) => {
      const { restore, spies } = spyConsole()
      try {
        const app = build({
          before: outer => outer,
          plugin: () => logixlysia(false as never),
          routes: routed => routed.get('/x', () => 'x')
        })

        const res = await app.handle(new Request('http://localhost/x'))
        await flushLogixlysia(false as never)

        expect([res.status, await res.text()]).toEqual([200, 'x'])
        expect(
          capturedText(spies).filter(line => /\/x\b/u.test(line))
        ).toHaveLength(1)
      } finally {
        restore()
      }
    }
  )

  test('a BigInt in context prints through {context} with the tree off', async () => {
    const { restore, spies } = spyConsole()
    try {
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              customLogFormat: '{method} {pathname} {status} {context}',
              showContextTree: false
            }
          })
        )
        .get('/x', ({ log }) => {
          log.mergeContext({ orderId: 10n })
          return 'ok'
        })

      const res = await app.handle(new Request('http://localhost/x'))

      expect(res.status).toBe(200)
      expect(
        capturedText(spies).some(line => line.includes('"orderId":"10"'))
      ).toBe(true)
    } finally {
      restore()
    }
  })

  test('a circular context prints through {context} with the tree off', async () => {
    const { restore, spies } = spyConsole()
    try {
      const node: Record<string, unknown> = { name: 'n' }
      node.self = node

      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              customLogFormat: '{method} {pathname} {status} {context}',
              showContextTree: false
            }
          })
        )
        .get('/x', ({ log }) => {
          log.mergeContext({ node })
          return 'ok'
        })

      const res = await app.handle(new Request('http://localhost/x'))

      expect(res.status).toBe(200)
      expect(
        capturedText(spies).some(line => line.includes('[Circular]'))
      ).toBe(true)
    } finally {
      restore()
    }
  })

  test('control characters in a context key are escaped, not printed', async () => {
    const { restore, spies } = spyConsole()
    try {
      const app = new Elysia()
        .use(logixlysia({ config: { useColors: false } }))
        .get('/x', ({ log }) => {
          log.info('search', { [`${ESCAPE}[31mRED\nFAKE`]: 'x' })
          return 'ok'
        })

      await app.handle(new Request('http://localhost/x'))

      const lines = capturedText(spies)
      expect(lines.some(line => line.includes(ESCAPE))).toBe(false)
      const record = lines.find(line => line.includes('search'))
      expect(record?.split('\n')).toHaveLength(2)
    } finally {
      restore()
    }
  })

  test('a context that refers to itself with contextDepth Infinity keeps the access line', async () => {
    const { restore, spies } = spyConsole()
    try {
      const onError = mock<(context: SinkErrorContext) => void>(() => {})
      const node: Record<string, unknown> = { id: 'n1' }
      node.self = node

      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              contextDepth: Number.POSITIVE_INFINITY,
              onError,
              useColors: false
            }
          })
        )
        .get('/loop', ({ log }) => {
          log.mergeContext({ node })
          return 'ok'
        })

      const res = await app.handle(new Request('http://localhost/loop'))

      expect(res.status).toBe(200)
      expect(onError).not.toHaveBeenCalled()
      const access = capturedText(spies).find(line =>
        line.includes('GET     /loop 200')
      )
      expect(access).toContain('node.id  n1')
      expect(access).toContain('[Circular]')
    } finally {
      restore()
    }
  })

  test('a throwing getter in nested context is printed as [Unserializable] and the line is kept', async () => {
    const { restore, spies } = spyConsole()
    try {
      const onError = mock<(context: SinkErrorContext) => void>(() => {})
      const user = {
        id: 7,
        get profile(): never {
          throw new Error('session closed')
        }
      }

      const app = new Elysia()
        .use(
          logixlysia({
            config: { contextDepth: 2, onError, useColors: false }
          })
        )
        .get('/checkout', ({ log }) => {
          log.info('checkout', { orderId: 'o-1', user })
          return 'ok'
        })

      const res = await app.handle(new Request('http://localhost/checkout'))

      expect(res.status).toBe(200)
      expect(onError).not.toHaveBeenCalled()
      const lines = capturedText(spies)
      const line = lines.find(text => text.includes(' checkout\n'))
      expect(line).toContain('orderId  o-1')
      expect(line).toContain('user.id  7')
      expect(line).toContain('user.profile  [Unserializable]')
      expect(lines.some(text => text.includes('session closed'))).toBe(false)
    } finally {
      restore()
    }
  })

  test('a nested object that cannot be inspected is printed as [Unserializable] and the line is kept', async () => {
    const { restore, spies } = spyConsole()
    try {
      const onError = mock<(context: SinkErrorContext) => void>(() => {})
      const unlistable = new Proxy(
        {},
        {
          ownKeys: () => {
            throw new Error('keys')
          }
        }
      )
      const revoked = Proxy.revocable({}, {})
      revoked.revoke()

      const app = new Elysia()
        .use(
          logixlysia({
            config: { contextDepth: 2, onError, useColors: false }
          })
        )
        .get('/x', ({ log }) => {
          log.mergeContext({
            orderId: 'o-1',
            revoked: revoked.proxy,
            unlistable
          })
          return 'ok'
        })

      const res = await app.handle(new Request('http://localhost/x'))

      expect(res.status).toBe(200)
      expect(onError).not.toHaveBeenCalled()
      const access = capturedText(spies).find(line =>
        line.includes('GET     /x 200')
      )
      expect(access).toContain('orderId  o-1')
      expect(access).toContain('revoked  [Unserializable]')
      expect(access).toContain('unlistable  [Unserializable]')
    } finally {
      restore()
    }
  })

  test('a failure while formatting is reported to onError as sink format', async () => {
    const { restore } = spyConsole()
    try {
      const onError = mock<(context: SinkErrorContext) => void>(() => {})
      const unlistable = new Proxy(
        {},
        {
          ownKeys: () => {
            throw new Error('keys')
          }
        }
      )

      const app = new Elysia()
        .use(logixlysia({ config: { contextDepth: 2, onError } }))
        .get('/x', ({ log }) => {
          log.info('x', unlistable)
          return 'ok'
        })

      const res = await app.handle(new Request('http://localhost/x'))

      expect(res.status).toBe(200)
      expect(onError.mock.calls[0]?.[0].sink).toBe('format')
    } finally {
      restore()
    }
  })
})
