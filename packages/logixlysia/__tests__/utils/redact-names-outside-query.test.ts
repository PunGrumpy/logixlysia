import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { redact, redactRequest } from '../../src/utils/redact'

const SESSION_ID = '1A2B3C4D5E6F'

describe('redact: a sensitive name=value outside a query', () => {
  test('masks a session id in a path parameter with no query after it', () => {
    expect(redact(`http://h.example/app/page;jsessionid=${SESSION_ID}`)).toBe(
      'http://h.example/app/page;jsessionid=[REDACTED]'
    )
  })

  test('masks a session id in a request path and keeps the query after it', () => {
    const out = redactRequest(
      new Request(`http://h.example/app/page;jsessionid=${SESSION_ID}?x=1`)
    )
    expect(out.url).toBe('http://h.example/app/page;jsessionid=[REDACTED]?x=1')
  })

  test('masks a session id in a request path with no query', () => {
    const out = redactRequest(
      new Request(`http://h.example/app/page;jsessionid=${SESSION_ID}`)
    )
    expect(out.url).toBe('http://h.example/app/page;jsessionid=[REDACTED]')
  })

  test('masks a token in a fragment and keeps the other pairs', () => {
    expect(
      redact(
        'https://app.example/cb#access_token=abc123def456&token_type=bearer'
      )
    ).toBe('https://app.example/cb#access_token=[REDACTED]&token_type=bearer')
  })

  test('masks a token in the fragment of a URL value', () => {
    const out = redact(
      new URL(
        'https://app.example/cb#access_token=abc123def456&token_type=bearer'
      )
    )
    expect(out.hash).toBe('#access_token=[REDACTED]&token_type=bearer')
  })

  test('masks the secrets of a form body and keeps the other pairs', () => {
    expect(
      redact(
        'grant_type=refresh_token&refresh_token=rt_abc123&client_secret=cs_abc123'
      )
    ).toBe(
      'grant_type=refresh_token&refresh_token=[REDACTED]&client_secret=[REDACTED]'
    )
  })

  test('masks the first pair of a form body', () => {
    expect(
      redact('client_secret=cs_abc123&grant_type=client_credentials')
    ).toBe('client_secret=[REDACTED]&grant_type=client_credentials')
  })

  test.each([
    'a=b',
    'x = y; token',
    'if (a;b=c) return',
    'SELECT * FROM t WHERE a=1;',
    'Tom & Jerry went home',
    'reset the password for the account'
  ])('leaves %s unchanged', text => {
    expect(redact(text)).toBe(text)
  })

  test('stays linear on a long run of ;a', () => {
    const input = `${';a'.repeat(50_000)}=`
    const start = performance.now()
    redact(input)
    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe('plugin: a session id in a path parameter', () => {
  test('autoRedact logs no part of the id', async () => {
    const transport = mock<
      (lvl: unknown, msg: unknown, meta?: unknown) => void
    >(() => {})
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            autoRedact: true,
            disableFileLogging: true,
            disableInternalLogger: true,
            transports: [{ log: transport }]
          }
        })
      )
      .get('/app/*', ({ request, store }) => {
        store.logger.info(request, 'page')
        return 'ok'
      })

    await app.handle(
      new Request(`http://localhost/app/page;jsessionid=${SESSION_ID}`)
    )

    expect(transport).toHaveBeenCalled()
    const logged = JSON.stringify(transport.mock.calls)
    expect(logged).toContain('jsessionid=[REDACTED]')
    for (const piece of [SESSION_ID, '1A2B', '5E6F']) {
      expect(logged).not.toContain(piece)
    }
  })
})
