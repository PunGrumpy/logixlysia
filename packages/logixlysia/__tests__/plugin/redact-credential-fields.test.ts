import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'

const MASKED = '[REDACTED]'
const OPAQUE = 'opaquekey07'

/** The context of a line whose handler logs `context`, with the bearer token of the request beside it. */
const loggedContext = async (context: Record<string, unknown>) => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: { transports: [memory], useTransportsOnly: true },
        preset: 'prod'
      })
    )
    // The field that @elysiajs/bearer derives.
    .derive(({ headers }) => ({
      bearer: headers.authorization?.slice('Bearer '.length)
    }))
    .get('/me', ({ bearer, request, store }) => {
      store.logger.info(request, 'signed in', { bearer, ...context })
      return 'ok'
    })
  await app.handle(
    new Request('http://localhost/me', {
      headers: { authorization: `Bearer ${OPAQUE}` }
    })
  )
  return memory.records[0]?.meta?.context as Record<string, unknown>
}

describe('autoRedact knows the names of a credential field', () => {
  test('masks the token that the bearer plugin puts in the context', async () => {
    expect(await loggedContext({})).toMatchObject({ bearer: MASKED })
  })

  test.each([
    'sessionCookie',
    'auth_cookie',
    'passwords',
    'oldPasswords',
    'secrets',
    'clientSecrets',
    'clientsecrets',
    'apiKeys',
    'api_keys',
    'apikeys',
    'signing-keys',
    'X-Access-Keys',
    'app[secrets]'
  ])('masks a list and a text under %s', async key => {
    expect(await loggedContext({ [key]: [OPAQUE] })).toMatchObject({
      [key]: MASKED
    })
    expect(await loggedContext({ [key]: OPAQUE })).toMatchObject({
      [key]: MASKED
    })
  })

  test('keeps counts, settings and other keys that only look alike', async () => {
    const context = {
      bearerFormat: 'opaque',
      cookieConsent: 'granted',
      foreignKeys: ['order_id'],
      inputTokens: 1200,
      keys: ['id', 'name'],
      monkeys: 'capuchin',
      primaryKeys: ['id'],
      secretsCount: 3,
      tokens: 12
    }
    expect(await loggedContext(context)).toMatchObject(context)
  })
})
