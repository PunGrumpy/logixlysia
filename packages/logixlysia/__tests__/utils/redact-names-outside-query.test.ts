import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { redact, redactRequest } from '../../src/utils/redact'
import { syntheticRequest } from '../../src/utils/synthetic-request'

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

  test('stays linear on long runs of pairs', () => {
    for (const input of [
      `${';a'.repeat(50_000)}=`,
      ';token=a'.repeat(12_500),
      `${';token=a&'.repeat(10_000)}?`,
      `${'a/'.repeat(50_000)};token=a`,
      `${'?;token=a'.repeat(11_000)}`
    ]) {
      const start = performance.now()
      redact(input)
      expect(performance.now() - start).toBeLessThan(500)
    }
  })
})

describe('redact: a path parameter value with an encoded delimiter', () => {
  test.each([
    ['page;password=my%23secret', 'secret'],
    ['page;jsessionid=1A2B%203C4D', '3C4D'],
    ['page;token=abc%26def', 'def']
  ])('masks all of %s in a request URL', (segment, tail) => {
    const { url } = redactRequest(
      new Request(`http://h.example/app/${segment}`)
    )
    expect(url).toContain('[REDACTED]')
    expect(url).not.toContain(tail)
  })

  test('masks all of the value in a URL value', () => {
    const { href } = redact(
      new URL('http://h.example/app/page;password=my%23secret')
    )
    expect(href).toContain('[REDACTED]')
    expect(href).not.toContain('secret')
  })

  test('keeps a harmless parameter after the masked one', () => {
    const { url } = redactRequest(
      new Request('http://h.example/app/page;jsessionid=A%20B;v=1/next')
    )
    expect(url).toBe('http://h.example/app/page;jsessionid=[REDACTED];v=1/next')
  })

  test.each([
    ['http://h.example/users/42/orders', 'http://h.example/users/42/orders'],
    [
      'http://h.example/users/a%40b.example/x',
      'http://h.example/users/%5BREDACTED%5D/x'
    ]
  ])('redacts %s with no parameter as before', (input, expected) => {
    expect(redactRequest(new Request(input)).url).toBe(expected)
  })
})

describe('redact: the first pair of form pairs', () => {
  test.each([
    'https://example.com/user-password-reset/page=1?a=2&b=3',
    'https://my-secret-host.example/v1/items=10?b=2&c=3'
  ])('does not read the URL %s as a field name', text => {
    expect(redact(text)).toBe(text)
  })

  test('masks a sensitive first field', () => {
    expect(redact('client_secret=abc&x=1')).toBe('client_secret=[REDACTED]&x=1')
  })
})

describe('redact: a path parameter on every URL route', () => {
  test('masks it in a request URL the parser leaves as written', () => {
    const { url } = redactRequest(
      new Request('http://h.example/app/page;password=&secret_tail')
    )
    expect(url).toBe('http://h.example/app/page;password=[REDACTED]')
  })

  test('masks it in a relative URL header', () => {
    const headers = redact(
      new Headers({ location: '/app/page;password=my&secret?x=1' })
    )
    expect(headers.get('location')).toBe('/app/page;password=redacted?x=1')
  })

  test('masks it in a job path', () => {
    const { url } = redactRequest(
      syntheticRequest('JOB', '/jobs/sync;token=abc&def')
    )
    expect(url).toBe('http://logixlysia.local/jobs/sync;token=[REDACTED]')
  })
})

describe('redact: a path parameter in plain text', () => {
  test.each([
    [
      'http://h.example/app/page;password=my&secret',
      'http://h.example/app/page;password=[REDACTED]'
    ],
    [
      'http://h.example/app/page;jsessionid=1A2B3C4D/orders?x=1&y=2',
      'http://h.example/app/page;jsessionid=[REDACTED]/orders?x=1&y=2'
    ],
    [
      'GET /cb?x=1 then /a;token=abc&def',
      'GET /cb?x=1 then /a;token=[REDACTED]'
    ]
  ])(
    'masks the value of %s up to the end of the parameter',
    (input, expected) => {
      expect(redact(input)).toBe(expected)
    }
  )

  test('keeps the segments after a parameter in a job path', () => {
    const { url } = redactRequest(
      syntheticRequest('JOB', '/jobs/sync;token=abc&def/run')
    )
    expect(url).toBe('http://logixlysia.local/jobs/sync;token=[REDACTED]/run')
  })

  test('keeps ; as a query separator after a ?', () => {
    expect(redact('/cb?a=1;token=abc&x=2')).toBe('/cb?a=1;token=[REDACTED]&x=2')
  })
})

describe('redact: a name after # or ; holds no /', () => {
  test.each([
    [
      'GET /api?config/db.password=SECRET&x=1',
      'GET /api?config/db.password=[REDACTED]&x=1'
    ],
    ['/cb?a/b[token]=SECRET', '/cb?a/b[token]=[REDACTED]'],
    ['/cb?x/y:secret=SECRET', '/cb?x/y:secret=[REDACTED]'],
    ['/cb?a=1&path/to.token=SECRET', '/cb?a=1&path/to.token=[REDACTED]'],
    [
      'https://x.com/api?config/db.password=SECRET',
      'https://x.com/api?config/db.password=[REDACTED]'
    ]
  ])('masks a name with / after ? or &: %s', (input, expected) => {
    expect(redact(input)).toBe(expected)
  })

  test.each([
    'https://example.com/#/user-password-reset/page=1',
    'error;https://my-secret-host.example/v1/items=10',
    'https://example.com/page?a=1&secret.example.com/x=2'
  ])('does not read a path in %s as a field name', text => {
    expect(redact(text)).toBe(text)
  })

  test.each([
    [
      'https://app.example/cb#access_token=abc',
      'https://app.example/cb#access_token=[REDACTED]'
    ],
    ['/cb?a=1&token=abc', '/cb?a=1&token=[REDACTED]']
  ])('still masks %s', (input, expected) => {
    expect(redact(input)).toBe(expected)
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
