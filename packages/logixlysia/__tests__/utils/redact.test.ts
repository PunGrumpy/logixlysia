import { describe, expect, test } from 'bun:test'
import { HttpError } from '../../src/interfaces'
import {
  buildPinoRedactPaths,
  isSensitiveKey,
  redact,
  redactRequest,
  redactString
} from '../../src/utils/redact'

const pemLine = (kind: 'BEGIN' | 'END', label: string): string =>
  `${'-'.repeat(5)}${kind} ${label}${'-'.repeat(5)}`

const pemBlock = (label: string): string =>
  [pemLine('BEGIN', label), 'MIIEow'.repeat(10), pemLine('END', label)].join(
    '\n'
  )

/** Joined at runtime: a secret scanner reads a whole JWT literal as a leaked token. */
const FAKE_JWT = [
  'eyJhbGciOiJIUzI1NiJ9',
  'eyJzdWIiOiIxIn0',
  'c2lnbmF0dXJl'
].join('.')

describe('redact patterns', () => {
  const rules = { patterns: [/cust_[a-z0-9]+/gu] }

  test('masks a matching string at every depth', () => {
    const error = new Error('lookup failed for cust_abc123')
    const out = redact(
      {
        error,
        list: ['cust_abc123', 'fine'],
        nested: { note: 'buyer cust_abc123' }
      },
      rules
    ) as {
      error: Error
      list: string[]
      nested: { note: string }
    }
    expect(out.nested.note).toBe('buyer [REDACTED]')
    expect(out.list).toEqual(['[REDACTED]', 'fine'])
    expect(out.error.message).toBe('lookup failed for [REDACTED]')
    expect(out.error.stack).not.toContain('cust_abc123')
  })

  test('masks a path segment, a query value and a header value in a request', () => {
    const request = new Request(
      'http://h/users/cust_abc123/orders?ref=cust_xyz9',
      { headers: { 'x-trace': 'for cust_k1' } }
    )
    const out = redactRequest(request, rules)
    expect(new URL(out.url).pathname).toBe('/users/[REDACTED]/orders')
    expect(new URL(out.url).searchParams.get('ref')).toBe('[REDACTED]')
    expect(out.headers.get('x-trace')).toBe('for [REDACTED]')
  })

  test('leaves one mask where a built-in shape matches the same text', () => {
    const out = redact('mail cust_abc123@example.com', {
      patterns: [/cust_[a-z0-9]+@example\.com/gu]
    })
    expect(out).toBe('mail [REDACTED]')
  })

  test('keeps the other segments and slashes of a path', () => {
    const out = redactRequest(new Request('http://h/a/cust_q1/b/c'), rules)
    expect(new URL(out.url).pathname).toBe('/a/[REDACTED]/b/c')
  })

  test('masks a host name and keeps its port', () => {
    const out = redactRequest(new Request('http://cust_q1.test:3000/a'), rules)
    expect(out.url).toBe('http://redacted.test:3000/a')
  })

  // A server can pass on a request line or Host header it did not normalise.
  test.each([
    ['/users/cust_q1', '/users/redacted'],
    ['http://10.1/x', 'http://redacted/x'],
    ['http://h/a b', 'http://h/a%20b'],
    ['http://h:4111111111111111/x', 'http://h:redacted/x'],
    ['HTTP://Other.test:80/a/../b{', 'http://other.test/b%7B']
  ])('treats the unserialised URL %s as before', (url, expected) => {
    const out = redactRequest({ method: 'GET', url } as Request, rules)
    expect(out.url).toBe(expected)
  })

  test('leaves a string with no match as it was', () => {
    expect(redact({ note: 'plain' }, rules)).toEqual({ note: 'plain' })
  })
})

describe('redactString', () => {
  test('redacts emails', () => {
    expect(redactString('My email is test@example.com')).toBe(
      'My email is [REDACTED]'
    )
    expect(redactString('test@example.com')).toBe('[REDACTED]')
  })

  test('redacts email in long percent run without hanging', () => {
    const input = `${'%'.repeat(50_000)}@example.com`
    const start = performance.now()
    const result = redactString(input)
    expect(performance.now() - start).toBeLessThan(500)
    expect(result.endsWith('[REDACTED]')).toBe(true)
  })

  test('redacts a JWT-shaped run of eyJ without hanging', () => {
    for (const input of ['eyJ'.repeat(34_000), 'eyJ_'.repeat(25_000)]) {
      const start = performance.now()
      redactString(input)
      expect(performance.now() - start).toBeLessThan(500)
    }
  })

  test('still redacts a JWT after =, a space or a parenthesis', () => {
    expect(redactString('token=eyJa.eyJb.c&x=1')).toBe('token=[REDACTED]&x=1')
    expect(redactString('(eyJa.eyJb.c)')).toBe('([REDACTED])')
    expect(redactString('Bearer eyJhbGciOi.eyJzdWIiOi.sig-_x')).not.toContain(
      'eyJ'
    )
  })

  test('redacts IPs', () => {
    expect(redactString('IP is 192.168.1.1')).toBe('IP is [REDACTED]')
  })

  test('redacts Luhn-valid PANs only', () => {
    expect(redactString('Card: 4111 1111 1111 1111')).toBe('Card: [REDACTED]')
    expect(redactString('Card: 1234-5678-9012-3456')).toBe(
      'Card: 1234-5678-9012-3456'
    )
  })

  test('does not redact millisecond timestamps as card numbers', () => {
    expect(redactString('ts: 1735689600000')).toBe('ts: 1735689600000')
    expect(redactString('ts: 1777123456789')).toBe('ts: 1777123456789')
  })

  test('redacts JWTs', () => {
    expect(
      redactString(
        'Token: eyJhbGciOiJIUzI1NiIsInR5cCI.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
      )
    ).toBe('Token: [REDACTED]')
  })

  test('masks the password of a URL in free text', () => {
    expect(redactString('dsn postgres://app:hunter2@db:5432/main')).toBe(
      'dsn postgres://app:[REDACTED]@db:5432/main'
    )
  })

  test('masks a URL password before the email pass can eat it, even with a dotted host', () => {
    expect(
      redactString('dsn postgres://app:hunter2@db.internal.example/main')
    ).toBe('dsn postgres://app:[REDACTED]@db.internal.example/main')
  })

  test.each([
    [
      'postgres://app:p@REST@localhost:5432/db',
      'postgres://app',
      '@localhost:5432/db'
    ],
    [
      'postgres://app:p@RE@ST@localhost:5432/db',
      'postgres://app',
      '@localhost:5432/db'
    ],
    [
      'postgres://app:p@REST@db.internal.example:5432/db',
      'postgres://app',
      '@db.internal.example:5432/db'
    ],
    [
      'postgres://app:p@REST@[::1]:5432/db',
      'postgres://app',
      '@[[REDACTED]]:5432/db'
    ],
    ['redis://:p@ss@cache:6379', 'redis://', '@cache:6379'],
    ['amqp://app:p@REST@mq?heartbeat=5', 'amqp://app', '@mq?heartbeat=5'],
    [
      'postgres://ops@corp:pREST@localhost/db',
      'postgres://ops@corp',
      '@localhost/db'
    ],
    [
      'mongodb://app:p@REST@h1:27017,h2:27017/db',
      'mongodb://app',
      '@h1:27017,h2:27017/db'
    ]
  ])('masks the whole password of %s', (url, before, after) => {
    const masked = `${before}:[REDACTED]${after}`
    expect(redactString(url)).toBe(masked)
    expect(redactString(`connect ${url} failed`)).toBe(
      `connect ${masked} failed`
    )
  })

  test('masks a URL password an earlier rule already masked a part of', () => {
    expect(
      redactString('postgres://app:p@tag-1@REST@localhost/db', [/tag-\d/gu])
    ).toBe('postgres://app:[REDACTED]@localhost/db')
  })

  test('masks the password of each URL in a string', () => {
    expect(
      redactString(
        'from redis://:p@1@a:6379,redis://:p@2@b:6379 to amqp://u:p@3@c'
      )
    ).toBe(
      'from redis://:[REDACTED]@a:6379,redis://:[REDACTED]@b:6379 to amqp://u:[REDACTED]@c'
    )
  })

  test('ends a URL password before the path, whatever address follows', () => {
    expect(redactString('postgres://u:p@db/x contact ops@example.com')).toBe(
      'postgres://u:[REDACTED]@db/x contact [REDACTED]'
    )
    expect(redactString('http://db:5432/x?to=a@b')).toBe(
      'http://db:5432/x?to=a@b'
    )
    expect(redactString('http://ops@db:5432/x')).toBe('http://ops@db:5432/x')
    expect(redactString('http://ops:@db/x')).toBe('http://ops:@db/x')
  })

  test.each([
    [
      '{"url":"http://localhost:3000","from":"a@x.io","code":500,"to":"b@x.io"}',
      '{"url":"http://localhost:3000","from":"[REDACTED]","code":500,"to":"[REDACTED]"}'
    ],
    [
      String.raw`{\"url\":\"http://localhost:3000\",\"from\":\"a@x.io\",\"to\":\"b@x.io\"}`,
      String.raw`{\"url\":\"http://localhost:3000\",\"from\":\"[REDACTED]\",\"to\":\"[REDACTED]\"}`
    ],
    [
      '{"dsn":"redis://:p@REST@cache:6379","code":500,"to":"b@x.io"}',
      '{"dsn":"redis://:[REDACTED]@cache:6379","code":500,"to":"[REDACTED]"}'
    ],
    [
      '{"url":"http://ops@localhost","from":"b@x.io","code":500}',
      '{"url":"http://ops@localhost","from":"[REDACTED]","code":500}'
    ],
    [
      '<redis://:pREST@cache:6379>,<ops:b@localhost>',
      '<redis://:[REDACTED]@cache:6379>,<ops:b@localhost>'
    ]
  ])('keeps the fields around the URL in %s', (text, masked) => {
    expect(redactString(text)).toBe(masked)
  })

  test.each(['p"REST', 'p<RE>ST', '123"REST', '123",REST'])(
    'masks the whole URL password %s',
    password => {
      expect(redactString(`postgres://app:${password}@localhost/db`)).toBe(
        'postgres://app:[REDACTED]@localhost/db'
      )
    }
  )

  test.each([
    [
      'amqp://u:p@h;password=a@REST failed',
      'amqp://u:[REDACTED]@h;password=[REDACTED] failed'
    ],
    [
      'https://u:p@h&token=a@REST failed',
      'https://u:[REDACTED]@h&token=[REDACTED] failed'
    ],
    ['amqp://u:p;x=1@h;vhost=a', 'amqp://u:[REDACTED]@h;vhost=a'],
    ['token=a http://u:p@b&c@h', 'token=[REDACTED] http://u:[REDACTED]@h']
  ])('masks the password and the pairs around the URL in %s', (url, masked) => {
    expect(redactString(url)).toBe(masked)
  })

  test('masks Bearer and Basic credentials', () => {
    expect(redactString('got Bearer abcdefghijklmnop.qrs')).toBe(
      'got Bearer [REDACTED]'
    )
    expect(redactString('Authorization: basic dXNlcjpwYXNz')).toBe(
      'Authorization: basic [REDACTED]'
    )
  })

  test('leaves prose after Bearer and Basic alone', () => {
    const prose = [
      'the bearer of this ring',
      'Basic authentication failed for user',
      'Bearer authentication required',
      'Basic subscription renewed'
    ]
    for (const text of prose) {
      expect(redactString(text)).toBe(text)
    }
  })

  test('leaves a long word after Bearer alone without hanging', () => {
    const input = `Bearer ${'a'.repeat(65_536)}`
    const start = performance.now()
    const result = redactString(input)
    expect(performance.now() - start).toBeLessThan(500)
    expect(result).toBe(input)
  })

  test('masks a long Bearer token without hanging', () => {
    const start = performance.now()
    const result = redactString(`Bearer ${'a'.repeat(65_536)}1`)
    expect(performance.now() - start).toBeLessThan(500)
    expect(result).toBe('Bearer [REDACTED]')
  })

  test('masks a URL password after a long word without hanging', () => {
    const word = 'a'.repeat(65_536)
    const start = performance.now()
    const result = redactString(`${word} postgres://app:hunter2@db/main`)
    expect(performance.now() - start).toBeLessThan(500)
    expect(result).toBe(`${word} postgres://app:[REDACTED]@db/main`)
  })

  test('masks a token with a known prefix', () => {
    const alnum36 = 'a1B2'.repeat(9)
    const tokens = [
      `ghp_${alnum36}`,
      `gho_${alnum36}`,
      `ghu_${alnum36}`,
      `ghs_${alnum36}`,
      `ghr_${alnum36}`,
      `github_pat_${'aB3_c'.repeat(6)}`,
      `npm_${alnum36}`,
      `sk-ant-${'aB3-x_9Z'.repeat(5)}`,
      `sk-proj-${'aB3-x_9Z'.repeat(5)}`,
      `sk_live_${'a1B2'.repeat(6)}`,
      `rk_live_${'a1B2'.repeat(6)}`,
      `xoxb-${'a1B2-'.repeat(6)}`,
      `xoxp-${'a1B2-'.repeat(6)}`,
      `xoxa-${'a1B2-'.repeat(6)}`,
      ['xapp', '1', 'A0B1C2D3E4F', '1234567890123', 'abcdef01'.repeat(8)].join(
        '-'
      ),
      `AKIA${'A1B2'.repeat(4)}`,
      `ASIA${'A1B2'.repeat(4)}`
    ]
    for (const token of tokens) {
      expect(redactString(`upstream said: ${token} is invalid`)).toBe(
        'upstream said: [REDACTED] is invalid'
      )
      expect(redactString(token)).toBe('[REDACTED]')
    }
  })

  test('masks the shortest key on its own', () => {
    const token = `xoxb-${'a1B2c'.repeat(2)}`
    expect(token).toHaveLength(15)
    expect(redactString(token)).toBe('[REDACTED]')
  })

  test('leaves look-alikes alone', () => {
    const lookAlikes = [
      'ghp_short',
      'npm_install',
      'sk_live_',
      'task-ant-hill-is-a-word-with-many-letters-in-it',
      'AKIAsomething',
      '550e8400-e29b-41d4-a716-446655440000',
      `M${'AKIA'}1234567890ABCDEF`
    ]
    for (const text of lookAlikes) {
      expect(redactString(text)).toBe(text)
    }
  })

  test('leaves a name that starts with xapp- alone', () => {
    for (const text of [
      'xapp-production',
      'xapp-staging-api',
      'xapp-health-check',
      '/services/xapp-gateway-v2'
    ]) {
      expect(redactString(text)).toBe(text)
    }
  })

  test('masks a whole key whose digits pass the card check', () => {
    // Each holds a digit run that passes the Luhn check, alone or with the next.
    const tokens = [
      ['xoxb', '214748364700', '1700000000004', 'AbCdEfGhIjKlMnOpQrStUvWx'],
      ['xoxb', '411111111111', '1111', 'SuperSecretBotToken24Ch'],
      [
        'xapp',
        '1',
        'A0123456789',
        '1700000000004',
        'abcdef0123456789abcdef0123456789'
      ],
      ['sk', 'proj', 'aB3xaB3xaB3x', '4111111111111111', 'Zq9w'.repeat(5)]
    ].map(parts => parts.join('-'))
    for (const token of tokens) {
      expect(redactString(token)).toBe('[REDACTED]')
      expect(redactString(`upstream said: ${token} is invalid`)).toBe(
        'upstream said: [REDACTED] is invalid'
      )
    }
  })

  test('masks a whole token used as the user part of a URL', () => {
    const token = `github_pat_${'aB3c'.repeat(5)}x1_${'Zq9w'.repeat(14)}abc`
    expect(token).toHaveLength(93)
    expect(redactString(`clone https://${token}@github.com/org/repo.git`)).toBe(
      'clone https://[REDACTED]@github.com/org/repo.git'
    )
  })

  test('masks a whole JWT whose signature starts like a key', () => {
    const jwt = `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.${'AKIA'}${'A1B2'.repeat(4)}-${'x9'.repeat(10)}`
    const key = `ghp_${'a1B2'.repeat(9)}`
    expect(redactString(jwt)).toBe('[REDACTED]')
    expect(redactString(`${jwt} ${key}`)).toBe('[REDACTED] [REDACTED]')
  })

  test('masks a whole Bearer or Basic credential that starts like a key', () => {
    const key = `sk-ant-${'aB3-x_9Z'.repeat(5)}`
    expect(redactString(`Authorization: Bearer ${key}`)).toBe(
      'Authorization: Bearer [REDACTED]'
    )
    const basic = `${'AKIA'}${'A1B2'.repeat(4)}+/dXNlcjpwYXNz`
    expect(redactString(`Authorization: Basic ${basic}`)).toBe(
      'Authorization: Basic [REDACTED]'
    )
  })

  test('masks a Bearer, Basic or JWT value that runs into an email, IP or card', () => {
    const card = '4111 1111 1111 1111'
    const jwt = FAKE_JWT
    const cases = [
      [
        `Paid with basic card-${card} exp 12/29`,
        'Paid with basic [REDACTED] exp 12/29'
      ],
      [
        `Authorization: Bearer abc123/${card}`,
        'Authorization: Bearer [REDACTED]'
      ],
      [
        'impersonating Bearer my-service@my-project.iam.gserviceaccount.com',
        'impersonating Bearer [REDACTED]'
      ],
      ['bearer token-value-123:fe80::1', 'bearer [REDACTED]'],
      [`${jwt}-8.8.8.8`, '[REDACTED][REDACTED]']
    ]
    for (const [input, expected] of cases) {
      expect(redactString(input)).toBe(expected)
    }
  })

  test('masks a credential that follows another credential', () => {
    const cases = [
      [
        'Bearer alice@example.com-Bearer abcDEF123456789xyz',
        'Bearer [REDACTED]Bearer [REDACTED]'
      ],
      [
        'Bearer 203.0.113.42/Basic dXNlcjpwYXNzd29yZA==',
        'Bearer [REDACTED]Basic [REDACTED]'
      ],
      [
        'Bearer abcdefgh-Bearer abcDEF123456789xyz',
        'Bearer [REDACTED]Bearer [REDACTED]'
      ],
      // The first token is short only once the second scheme is cut off it.
      [
        'Bearer abc123/Basic dXNlcjpwYXNzd29yZA==',
        'Bearer [REDACTED]Basic [REDACTED]'
      ],
      ['Bearer abc1-Basic and more', 'Bearer [REDACTED]Basic and more']
    ]
    for (const [input, expected] of cases) {
      expect(redactString(input)).toBe(expected)
    }
  })

  test('a JWT does not run on through a value masked after it', () => {
    const jwt = FAKE_JWT
    expect(
      redactString(`${jwt}-1-::ffff:c000:280-1-Bearer 0123456789abcdef`)
    ).toBe('[REDACTED][REDACTED]-1-Bearer [REDACTED]')
    expect(redactString(`${jwt}[REDACTED]${jwt}`)).toBe(
      '[REDACTED][REDACTED][REDACTED]'
    )
  })

  test('masks a Bearer credential whose key is followed by more token', () => {
    const key = `sk-ant-${'aB3-x_9Z'.repeat(5)}`
    expect(redactString(`Authorization: Bearer ${key}/tail==`)).toBe(
      'Authorization: Bearer [REDACTED]'
    )
  })

  test('masks a whole key that a redactPatterns entry also matches', () => {
    const token = [
      'xoxb',
      '123456789012',
      '1234567890123',
      'AbCdEfGhIjKlMnOpQrStUvWx'
    ].join('-')
    const patterns = [/\b\d{13}\b/gu]
    expect(redactString(`slack said: ${token} is invalid`, patterns)).toBe(
      'slack said: [REDACTED] is invalid'
    )
    expect(redactString(token, patterns)).toBe('[REDACTED]')
  })

  test('runs the value rules on what redactPatterns leave', () => {
    expect(redactString('x4111111111111111', [/x/gu])).toBe(
      '[REDACTED][REDACTED]'
    )
  })

  test('keeps a short clean string as written', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000'
    expect(redactString(uuid)).toBe(uuid)
    expect(redactString(uuid, [/cust_[a-z0-9]+/gu])).toBe(uuid)
  })

  test('masks a PEM private key block', () => {
    const body = ['MIIEow', 'IBAAKC', 'AQEAx9'].map(line => line.repeat(10))
    for (const label of [
      'RSA PRIVATE KEY',
      'PRIVATE KEY',
      'OPENSSH PRIVATE KEY'
    ]) {
      const block = [
        pemLine('BEGIN', label),
        ...body,
        pemLine('END', label)
      ].join('\n')
      expect(redactString(`loaded key:\n${block}\nfrom disk`)).toBe(
        'loaded key:\n[REDACTED]\nfrom disk'
      )
    }
  })

  test('masks a private key block written into a JSON string', () => {
    const block = [
      pemLine('BEGIN', 'PRIVATE KEY'),
      'MIIEow'.repeat(10),
      pemLine('END', 'PRIVATE KEY')
    ].join('\n')
    expect(redactString(JSON.stringify({ key: block }))).toBe(
      '{"key":"[REDACTED]"}'
    )
  })

  test('leaves a begin line whose header does not close on that line', () => {
    const text = `note ${pemLine('BEGIN', 'something').slice(0, -5)}\nnormal log line\nwe mention PRIVATE KEY${'-'.repeat(5)}\nrest of log`
    expect(redactString(text)).toBe(text)
    expect(
      redactString(`${text}\n${pemLine('BEGIN', 'PRIVATE KEY')}\nabc`)
    ).toBe(`${text}\n[REDACTED]`)
  })

  test('masks to the end when a private key block has no end line', () => {
    expect(redactString(`key: ${pemLine('BEGIN', 'PRIVATE KEY')}\nabc`)).toBe(
      'key: [REDACTED]'
    )
  })

  test('masks to the end when an end line does not close', () => {
    const text = [
      pemLine('BEGIN', 'PRIVATE KEY'),
      'AAAA',
      pemLine('END', 'PRIVATE KEY').slice(0, -5),
      `log ${pemLine('BEGIN', 'PRIVATE KEY')}`,
      'SECRETBODY2',
      pemLine('END', 'PRIVATE KEY'),
      'trailer'
    ].join('\n')
    expect(redactString(text)).toBe('[REDACTED]')
  })

  test('leaves a public key and a certificate alone', () => {
    for (const label of ['PUBLIC KEY', 'CERTIFICATE']) {
      const block = [
        pemLine('BEGIN', label),
        'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA',
        pemLine('END', label)
      ].join('\n')
      expect(redactString(block)).toBe(block)
    }
  })

  test('stays fast on adversarial input', () => {
    for (const input of [
      'ghp_'.repeat(50_000),
      pemLine('BEGIN', 'PRIVATE KEY').repeat(20_000)
    ]) {
      const start = performance.now()
      redactString(input)
      expect(performance.now() - start).toBeLessThan(500)
    }
  })
})

const HEX_DIGITS = '0123456789abcdef'

/** Version 4 UUIDs from a fixed Park-Miller seed, so every run checks the same ones. */
const seededUuids = (count: number): string[] => {
  let state = 20_261_215
  // The top 4 of the generator's 31 bits.
  const nextNibble = (): number => {
    state = (state * 48_271) % 2_147_483_647
    return Math.floor(state / 134_217_728)
  }
  const uuids: string[] = []
  for (let i = 0; i < count; i += 1) {
    let hex = ''
    for (let nibble = 0; nibble < 32; nibble += 1) {
      let value = nextNibble()
      if (nibble === 12) {
        value = 4
      } else if (nibble === 16) {
        value = 8 + (value % 4)
      }
      hex += HEX_DIGITS.charAt(value)
    }
    uuids.push(
      [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20)
      ].join('-')
    )
  }
  return uuids
}

describe('redactString: card numbers', () => {
  // Its last two groups join into 16 digits that pass the Luhn check.
  const uuid = 'c2b432a3-1d2c-415a-9013-486465219787'
  // Its first three groups join into a Luhn-valid Visa number.
  const visaShapedUuid = '41234567-8901-4238-9abc-def012345678'

  test('keeps a UUID whose digit groups pass the Luhn check', () => {
    for (const id of [uuid, visaShapedUuid]) {
      expect(redactString(id)).toBe(id)
      expect(redactString(id.toUpperCase())).toBe(id.toUpperCase())
      expect(redactString(`request ${id} failed`)).toBe(`request ${id} failed`)
      expect(redactString(`/orders/${id}`)).toBe(`/orders/${id}`)
    }
  })

  test('keeps every UUID in a seeded sample', () => {
    const changed: string[] = []
    for (const id of seededUuids(200_000)) {
      if (redactString(id) !== id) {
        changed.push(id)
      }
    }
    expect(changed).toEqual([])
  })

  test('keeps numeric ids and millisecond timestamps that pass the Luhn check', () => {
    for (const id of [
      '1191168947441893407',
      '1734220800000',
      '123456789012345671'
    ]) {
      expect(redactString(id)).toBe(id)
      expect(redactString(`job finished at ${id}`)).toBe(
        `job finished at ${id}`
      )
    }
  })

  test('redacts a card written next to a UUID and keeps the UUID', () => {
    expect(redactString(`id ${uuid} card 4111 1111 1111 1111`)).toBe(
      `id ${uuid} card [REDACTED]`
    )
    expect(redactString(`4111111111111111-${uuid}`)).toBe(`[REDACTED]-${uuid}`)
  })
})

/** `DE89370400440532013000` as printed: groups of four split by spaces. */
const inGroups = (iban: string): string => iban.replaceAll(/.{4}(?!$)/gu, '$& ')

describe('redactString: IBANs', () => {
  // The SWIFT registry's examples, at least one of each length.
  const examples = [
    'DE89370400440532013000',
    'GB29NWBK60161331926819',
    'FR1420041010050500013M02606',
    'NL91ABNA0417164300',
    'NO9386011117947',
    'MT84MALT011000012345MTLCAST001S',
    'BE68539007547034',
    'MK07250120000058984',
    'AT611904300234573201',
    'CH9300762011623852957',
    'AE070331234567890123456',
    'AD1200012030200359100100',
    'PT50000201231234567890154',
    'TR330006100519786457841326',
    'PL61109010140000071219812874',
    'BR1800360305000010009795493C1',
    'KW81CBKU0000000000001234560101',
    'LC55HEMM000100010012001200023015',
    'RU0304452522540817810538091310419'
  ]

  test('masks an IBAN, compact or in groups, wherever it stands', () => {
    for (const iban of examples.flatMap(e => [e, inGroups(e)])) {
      expect(redactString(iban)).toBe('[REDACTED]')
      expect(redactString(`refund to ${iban} sent`)).toBe(
        'refund to [REDACTED] sent'
      )
      expect(redactString(`(iban:${iban}),`)).toBe('(iban:[REDACTED]),')
    }
  })

  test('masks an IBAN in a nested context value', () => {
    expect(
      redact({ context: { payout: { account: inGroups(examples[1] ?? '') } } })
    ).toEqual({ context: { payout: { account: '[REDACTED]' } } })
  })

  test('ends the mask where the country length ends the IBAN', () => {
    expect(redactString('to DE89 3704 0044 0532 0130 00 EUR 20')).toBe(
      'to [REDACTED] EUR 20'
    )
    expect(redactString('to BE68 5390 0754 7034 EUR 20')).toBe(
      'to [REDACTED] EUR 20'
    )
    expect(redactString('ref AB12 DE89 3704 0044 0532 0130 00')).toBe(
      'ref AB12 [REDACTED]'
    )
  })

  test('masks a whole IBAN whose later groups are an IBAN too', () => {
    expect(
      redactString('to MT93 BE68 5390 0754 7034 ABCD 1234 XYZ today')
    ).toBe('to [REDACTED] today')
  })

  test('masks a whole IBAN whose digit groups make a card number', () => {
    // 4111 1111 1111 1111 is a Luhn-valid Visa number.
    expect(redactString('to DE95 4111 1111 1111 1111 00 today')).toBe(
      'to [REDACTED] today'
    )
  })

  test('keeps text that only looks like an IBAN', () => {
    for (const text of [
      // Wrong check digits.
      'DE88370400440532013000',
      'DE88 3704 0044 0532 0130 00',
      // Passes the mod 97 check as DE97… does, but 00 is never a check number.
      'DE00370400440532013050',
      // Right check digits, one character too many for Germany.
      'DE543704004405320130001',
      // Right check digits, no such country.
      'ZZ22370400440532013000',
      'de89370400440532013000',
      'xDE89370400440532013000',
      'DE89370400440532013000abc',
      'JP42K9X2M7QZ4H8R',
      'C2B432A3-1D2C-415A-9013-486465219787',
      `DE89370400440532013000${'ABCDEF0123456789'.repeat(3)}`,
      Buffer.from('DE89370400440532013000 any bytes at all').toString('base64')
    ]) {
      expect(redactString(text)).toBe(text)
      expect(redactString(`id ${text} done`)).toBe(`id ${text} done`)
    }
  })

  test('stays linear on long runs of IBAN-shaped text', () => {
    for (const input of ['AA00 '.repeat(80_000), 'DE89'.repeat(100_000)]) {
      const start = performance.now()
      redactString(input)
      expect(performance.now() - start).toBeLessThan(500)
    }
  })
})

describe('redactString: query values by name', () => {
  test('masks a signature and a token in a URL quoted in an error message', () => {
    const signature = 'ab'.repeat(32)
    expect(
      redactString(
        `fetch failed https://bucket.example/o?X-Amz-Signature=${signature}&token=zzzzzzzzzz rest`
      )
    ).toBe(
      'fetch failed https://bucket.example/o?X-Amz-Signature=[REDACTED]&token=[REDACTED] rest'
    )
  })

  test('masks a short path that holds nothing else to mask', () => {
    expect(redactString('/cb?token=abc')).toBe('/cb?token=[REDACTED]')
  })

  test('keeps the closing quote of a URL inside JSON', () => {
    expect(
      redactString('{"url":"https://x.example/cb?api_key=PLAIN&page=2"}')
    ).toBe('{"url":"https://x.example/cb?api_key=[REDACTED]&page=2"}')
  })

  test.each([
    ['/cb?token=abc#done', '/cb?token=[REDACTED]#done'],
    ['/a;jsessionid=XYZ?x=1', '/a;jsessionid=[REDACTED]'],
    ['/cb?to%6Ben=abc', '/cb?to%6Ben=[REDACTED]'],
    ['/cb?api%5Fkey=abc', '/cb?api%5Fkey=[REDACTED]']
  ])('masks %s', (input, expected) => {
    expect(redactString(input)).toBe(expected)
  })

  test.each([
    [
      'https://app.example/cb?next=https://target.example/?token=opaque',
      'https://app.example/cb?next=https://target.example/?token=[REDACTED]'
    ],
    ['/login?next=/cb?token=SECRET1', '/login?next=/cb?token=[REDACTED]'],
    [
      'https://a.example/?q=1,https://b.example/?token=SECRET1',
      'https://a.example/?q=1,https://b.example/?token=[REDACTED]'
    ]
  ])(
    'masks a query value in a URL nested in another value: %s',
    (input, expected) => {
      expect(redactString(input)).toBe(expected)
    }
  )

  test('masks a value that holds an apostrophe whole', () => {
    expect(redactString("fetch failed https://h.example/?token=abc'def")).toBe(
      'fetch failed https://h.example/?token=[REDACTED]'
    )
  })

  test('masks a sensitive value that holds a ? as one value', () => {
    expect(redactString('/cb?token=abc?def')).toBe('/cb?token=[REDACTED]')
  })

  test('masks a query name listed in redactKeys', () => {
    expect(
      redactString('/cb?customerRef=abc', undefined, ['customer-ref'])
    ).toBe('/cb?customerRef=[REDACTED]')
  })

  test('masks a query name from the redact rules in a record and an error', () => {
    const rules = { keys: ['customer-ref'] }
    expect(redact({ note: 'GET /cb?customerRef=abc' }, rules)).toEqual({
      note: 'GET /cb?customerRef=[REDACTED]'
    })
    expect(
      (redact(new Error('GET /cb?customerRef=abc failed'), rules) as Error)
        .message
    ).toBe('GET /cb?customerRef=[REDACTED] failed')
  })

  test('masks a percent-encoded non-ASCII name listed in redactKeys', () => {
    expect(
      redactString('/cb?contrase%C3%B1a=abc', undefined, ['contraseña'])
    ).toBe('/cb?contrase%C3%B1a=[REDACTED]')
  })

  test.each([
    'what? x=1',
    '/cb?page=2&sort=asc',
    'a ? b = c',
    '?token=',
    'a=1 b=2',
    'token=abc'
  ])('keeps %p as written', input => {
    expect(redactString(input)).toBe(input)
  })

  test('leaves a masked key as one marker', () => {
    const key = `${['gh', 'p_'].join('')}${'A1b2'.repeat(9)}`
    const out = redactString(`see /cb?token=${key}`)
    expect(out).toBe('see /cb?token=[REDACTED]')
    expect(out.split('[REDACTED]')).toHaveLength(2)
  })

  test('still applies a caller pattern that spans the name and the value', () => {
    expect(
      redactString('/cb?token=cust_ab12', [/token=cust_[a-z0-9]+/gu])
    ).not.toContain('cust_ab12')
  })

  test.each([
    ['Bearer', 'abcdef12345'],
    ['Basic', 'dXNlcjpwYXNz']
  ])('still masks a %s credential after a sensitive name', (scheme, value) => {
    expect(redactString(`/cb?authorization=${scheme} ${value}`)).not.toContain(
      value
    )
  })

  test('masks query values in a record and in an error message', () => {
    expect(
      redact({ url: 'https://x.example/cb?api_key=PLAINVALUE123&sig=SIGVALUE' })
    ).toEqual({ url: 'https://x.example/cb?api_key=[REDACTED]&sig=[REDACTED]' })
    expect(
      (redact(new Error('GET /o?token=abc failed')) as Error).message
    ).toBe('GET /o?token=[REDACTED] failed')
  })
})

describe('a redactPatterns match that includes a key', () => {
  /** Joined at runtime: a secret scanner reads a whole key id literal as a leaked key. */
  const awsKeyId = ['AK', 'IA', 'Q7ZX2M9PLT4RW8YB'].join('')
  const awsSecret = 'wJalr'.padEnd(40, 'Xq7/')
  const githubToken = `${['gh', 'p_'].join('')}${'A1b2'.repeat(9)}`
  const slackToken = [
    'xoxb',
    '123456789012',
    '1234567890123',
    'AbCdEfGhIjKlMnOpQrStUvWx'
  ].join('-')

  test('masks a key id and the secret a pattern pairs with it', () => {
    expect(
      redactString(`S3 sign failed for ${awsKeyId}:${awsSecret}`, [
        /A[KS]IA[A-Z0-9]{16}[:/ ][A-Za-z0-9/+=]{40}/gu
      ])
    ).toBe('S3 sign failed for [REDACTED]')
  })

  test('masks a secret a pattern finds by looking behind at a key id', () => {
    expect(
      redactString(`S3 sign failed for ${awsKeyId}:${awsSecret}`, [
        /(?<=A[KS]IA[A-Z0-9]{16}:)[A-Za-z0-9/+=]{40}/gu
      ])
    ).toBe('S3 sign failed for [REDACTED]:[REDACTED]')
  })

  test('masks a token a pattern matches from a key prefix to its end', () => {
    expect(
      redactString(`push rejected for ${githubToken}-internal-7731 by policy`, [
        /ghp_\w+-internal-\w+/gu
      ])
    ).toBe('push rejected for [REDACTED] by policy')
  })

  test('masks a whole key when a pattern matches a piece inside it', () => {
    expect(
      redactString(`slack said: ${slackToken} is invalid`, [/\d{6,}/gu])
    ).toBe('slack said: [REDACTED] is invalid')
  })

  test('masks a key and a pattern match elsewhere in the text', () => {
    expect(
      redactString(`${slackToken} rejected for cust_abc123`, [
        /cust_[a-z0-9]+/gu
      ])
    ).toBe('[REDACTED] rejected for [REDACTED]')
  })

  test('masks a pattern match between two keys', () => {
    expect(
      redactString(
        `${slackToken} rejected for cust_abc123, retried with ${githubToken}`,
        [/cust_[a-z0-9]+/gu]
      )
    ).toBe('[REDACTED] rejected for [REDACTED], retried with [REDACTED]')
  })

  test('masks a whole key when a pattern match ends inside it', () => {
    expect(redactString(`token ${githubToken}-suffix`, [/token \S{4}/gu])).toBe(
      '[REDACTED]-suffix'
    )
  })

  test('does not run a pattern on the markers it wrote', () => {
    // `[A-Z0-9]{8,}` matches the word inside `[REDACTED]`. Run twice, it wraps
    // its own marker, and the Bearer rule then leaves the rest of the value.
    expect(
      redactString(
        `key=${awsKeyId} Authorization: Bearer ORDER123/secret_tail`,
        [/[A-Z0-9]{8,}/gu]
      )
    ).toBe('key=[REDACTED] Authorization: Bearer [REDACTED]')
  })

  test('runs the patterns in order beside a key, as it does without one', () => {
    const patterns = [/cust_[a-z0-9]+/gu, /\[REDACTED\]:secret_[a-z0-9]+/gu]
    expect(redactString('cust_123:secret_abc', patterns)).toBe('[REDACTED]')
    expect(redactString(`${awsKeyId} cust_123:secret_abc`, patterns)).toBe(
      '[REDACTED] [REDACTED]'
    )
  })

  test('applies the patterns alone to text without a key', () => {
    const text = 'order 1234567 for cust_abc123 shipped'
    const patterns = [/cust_[a-z0-9]+/gu, /\d{6,}/gu]
    let expected = text
    for (const pattern of patterns) {
      expected = expected.replaceAll(pattern, '[REDACTED]')
    }
    expect(redactString(text, patterns)).toBe(expected)
  })
})

describe('a private key block ends on a private key end line', () => {
  const dashes = '-'.repeat(5)

  test('runs past an end line of another label', () => {
    const text = [
      pemLine('BEGIN', 'PRIVATE KEY'),
      'MIIEow'.repeat(10),
      `${dashes}END sk-proj-abc${dashes}TAILSECRET0123456789abcdef`
    ].join('\n')
    expect(redactString(`key: ${text}`)).toBe('key: [REDACTED]')
  })

  test('runs past an end line that a later header closes', () => {
    const text = [
      pemLine('BEGIN', 'RSA PRIVATE KEY'),
      'AAAA',
      pemLine('END', 'RSA PRIVATE KEY').slice(0, -5),
      pemLine('BEGIN', 'EC PRIVATE KEY'),
      'ECSECRETBODY'.repeat(4),
      pemLine('END', 'EC PRIVATE KEY')
    ].join('\n')
    expect(redactString(JSON.stringify({ key: text }))).toBe(
      '{"key":"[REDACTED]"}'
    )
  })

  test('keeps the text after a well-formed block', () => {
    const block = [
      pemLine('BEGIN', 'PRIVATE KEY'),
      'MIIEow'.repeat(10),
      pemLine('END', 'PRIVATE KEY')
    ].join('\n')
    expect(redactString(`${block}\nloaded from disk`)).toBe(
      '[REDACTED]\nloaded from disk'
    )
  })

  test('masks two well-formed blocks and keeps the text between them', () => {
    expect(
      redactString(
        `${pemBlock('RSA PRIVATE KEY')}\nthen\n${pemBlock('EC PRIVATE KEY')}\nend`
      )
    ).toBe('[REDACTED]\nthen\n[REDACTED]\nend')
  })
})

const createHeaders = (): Headers =>
  new Headers({
    authorization: 'Bearer TEST_TOKEN',
    cookie: 'sid=TEST_SESSION',
    'x-trace': 'ok',
    'x-user-email': 'a@b.co'
  })

describe('redact', () => {
  test('redacts deeply nested objects', () => {
    const original = {
      message: 'Hello',
      user: {
        email: 'test@example.com',
        ip: '10.0.0.1'
      }
    }
    const result = redact(original)

    expect(result).toEqual({
      message: 'Hello',
      user: {
        email: '[REDACTED]',
        ip: '[REDACTED]'
      }
    })

    expect(original.user.email).toBe('test@example.com')
  })

  test('handles arrays', () => {
    const arr = ['test@example.com', 123]
    const result = redact(arr)
    expect(result).toEqual(['[REDACTED]', 123])
  })

  test('handles Error objects', () => {
    const err = new Error('Failed for test@example.com')
    const result = redact(err) as Error
    expect(result.message).toBe('Failed for [REDACTED]')
  })

  test('preserves HttpError subclass and status', () => {
    const err = new HttpError(404, 'Not found: test@example.com')
    const result = redact(err)
    expect(result).toBeInstanceOf(HttpError)
    expect((result as HttpError).status).toBe(404)
    expect(result.message).toBe('Not found: [REDACTED]')
  })

  test('preserves custom Error subclasses', () => {
    class CustomCodeError extends Error {
      readonly code: string
      constructor(message: string, code: string) {
        super(message)
        this.name = 'CustomCodeError'
        this.code = code
      }
    }
    const err = new CustomCodeError('x@test.com', 'E1')
    const result = redact(err)
    expect(result).toBeInstanceOf(CustomCodeError)
    expect((result as CustomCodeError).code).toBe('E1')
    expect(result.message).toBe('[REDACTED]')
  })

  test('replaces circular object references without stack overflow', () => {
    const root: Record<string, unknown> = { id: 1 }
    root.self = root
    const result = redact(root) as Record<string, unknown>
    expect(result.id).toBe(1)
    expect(result.self).toBe('[Circular]')
  })

  test('replaces circular array references', () => {
    const arr: unknown[] = []
    arr.push(arr)
    const result = redact(arr) as unknown[]
    expect(result[0]).toBe('[Circular]')
  })

  test('redacts Error with circular custom property', () => {
    const err = new Error('e@test.com')
    const errRecord = err as Error & Record<string, unknown>
    errRecord.loop = err
    const result = redact(err) as Error & Record<string, unknown>
    expect(result.message).toBe('[REDACTED]')
    expect(result.loop).toBe('[Circular]')
  })

  test('redacts shared non-cyclic references twice (DAG)', () => {
    const shared = { email: 'shared@example.com' }
    const root = { a: shared, b: shared }
    const result = redact(root) as {
      a: { email: string }
      b: { email: string }
    }
    expect(result.a.email).toBe('[REDACTED]')
    expect(result.b.email).toBe('[REDACTED]')
    expect(result.a).not.toBe(result.b)
  })

  test('redacts sensitive object keys by name', () => {
    expect(redact({ password: 'hunter2' })).toEqual({
      password: '[REDACTED]'
    })
  })

  test('redacts sensitive nested keys but keeps unrelated keys', () => {
    const result = redact({ user: { apiKey: 'abc', name: 'ok' } })
    expect(result).toEqual({ user: { apiKey: '[REDACTED]', name: 'ok' } })
  })

  test('redacts a vendor-prefixed API key in an object and keeps unrelated keys', () => {
    expect(redact({ name: 'ok', stripeApiKey: 'sk_x' })).toEqual({
      name: 'ok',
      stripeApiKey: '[REDACTED]'
    })
  })

  test('redacts a key added via extraKeys', () => {
    expect(redact({ custom: 'v' }, { keys: ['custom'] })).toEqual({
      custom: '[REDACTED]'
    })
  })

  test('returns the same object reference when nothing needs redacting', () => {
    const original = { count: 3, message: 'all good', nested: { ok: true } }
    const result = redact(original)
    expect(result).toBe(original)
  })

  test('returns the same array reference when nothing needs redacting', () => {
    const original = [1, 'safe', { ok: true }]
    const result = redact(original)
    expect(result).toBe(original)
  })

  test('changed objects still return new references and leave the original unmutated', () => {
    const original = { user: { email: 'test@example.com', name: 'ok' } }
    const result = redact(original)
    expect(result).not.toBe(original)
    expect((result as typeof original).user).not.toBe(original.user)
    expect(original.user.email).toBe('test@example.com')
  })

  test('keeps an own __proto__ key as a key instead of re-parenting the copy', () => {
    const body = JSON.parse(
      '{"__proto__":{"requestId":"forged"},"email":"a@b.co"}'
    )
    const result = redact(body) as Record<string, unknown>
    expect(Object.keys(result)).toEqual(['__proto__', 'email'])
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
    expect('requestId' in result).toBe(false)
    expect(result.email).toBe('[REDACTED]')
  })

  test('keeps an own __proto__ key as a key in a nested object', () => {
    const context = JSON.parse(
      '{"__proto__":{"requestId":"forged"},"email":"a@b.co"}'
    )
    const result = redact({ context }) as {
      context: Record<string, unknown>
    }
    expect(Object.keys(result.context)).toEqual(['__proto__', 'email'])
    expect(Object.getPrototypeOf(result.context)).toBe(Object.prototype)
    expect('requestId' in result.context).toBe(false)
    expect(result.context.email).toBe('[REDACTED]')
  })

  test('a redacted Error is never the original instance, even when nothing changed', () => {
    const original = new Error('nothing sensitive')
    const result = redact({ error: original }) as { error: Error }
    expect(result.error).not.toBe(original)
    expect(result.error).toBeInstanceOf(Error)
    expect(result.error.message).toBe('nothing sensitive')
  })

  test('only clones the branch containing a change; sibling branches keep their reference', () => {
    const unrelated = { safe: true }
    const original = { a: unrelated, b: { email: 'x@example.com' } }
    const result = redact(original) as typeof original
    expect(result).not.toBe(original)
    expect(result.a).toBe(unrelated)
    expect(result.b).not.toBe(original.b)
  })

  test('redacts an error whose name and message are inherited accessors', () => {
    const out = redact(
      new DOMException('timed out', 'TimeoutError')
    ) as DOMException
    expect(out).toBeInstanceOf(DOMException)
    expect(out.name).toBe('TimeoutError')
    expect(out.message).toBe('timed out')
    expect(out.code).toBe(23)
  })

  test('redacts an error with a getter-only name', () => {
    const err = new Error('x@y.com')
    Object.setPrototypeOf(
      err,
      Object.create(Error.prototype, {
        name: { configurable: true, get: () => 'Named' }
      })
    )
    const out = redact(err)
    expect(out.name).toBe('Named')
    expect(out.message).toBe('[REDACTED]')
  })

  test('keeps message, name and stack non-enumerable', () => {
    const out = redact(new Error('x'))
    expect(Object.keys(out)).toEqual([])
    expect(JSON.stringify(out)).toBe('{}')
  })

  test('walks the output of toJSON', () => {
    const vault = {
      held: 'k-1',
      toJSON() {
        return { apiKey: this.held }
      }
    }
    const out: unknown = redact({ vault })
    expect(out).toEqual({ vault: { apiKey: '[REDACTED]' } })
  })

  test('walks a toJSON that returns its own object instead of reporting a cycle', () => {
    const self = {
      apiKey: 'k-1',
      toJSON() {
        return this
      }
    }
    const out = redact({ self }) as { self: { apiKey: string } }
    expect(out.self.apiKey).toBe('[REDACTED]')
  })

  test('walks a CookieMap through toJSON', () => {
    const out: unknown = redact({
      jar: new Bun.CookieMap('token=abc; theme=dark')
    })
    expect(out).toEqual({ jar: { theme: 'dark', token: '[REDACTED]' } })
  })

  test('replaces a throwing toJSON with [Unserializable]', () => {
    const bad = {
      toJSON: () => {
        throw new Error('x')
      }
    }
    const out: unknown = redact({ bad })
    expect(out).toEqual({ bad: '[Unserializable]' })
  })

  test('passes byte buffers through by reference', () => {
    const bytes = Buffer.from('abc')
    expect(redact({ bytes }).bytes).toBe(bytes)
  })

  test('masks a cookies field by name', () => {
    expect(redact({ cookies: 'a=b' })).toEqual({ cookies: '[REDACTED]' })
  })

  test('bounds the walk depth', () => {
    let deep: unknown = 'leaf'
    for (let i = 0; i < 20_000; i += 1) {
      deep = [deep]
    }
    const start = performance.now()
    const out = redact({ deep })
    expect(performance.now() - start).toBeLessThan(500)
    expect(JSON.stringify(out)).toContain('[Depth]')
  })

  describe('built-in non-plain objects', () => {
    test('redacts Headers values and returns a new Headers', () => {
      const out = redact({ headers: createHeaders() })
      expect(out.headers).toBeInstanceOf(Headers)
      expect(out.headers.get('authorization')).toBe('[REDACTED]')
      expect(out.headers.get('cookie')).toBe('[REDACTED]')
      expect(out.headers.get('x-trace')).toBe('ok')
      expect(out.headers.get('x-user-email')).toBe('[REDACTED]')
      const serialized = JSON.stringify([...out.headers])
      expect(serialized).not.toContain('TEST_TOKEN')
      expect(serialized).not.toContain('TEST_SESSION')
    })

    test('leaves the original Headers untouched', () => {
      const original = createHeaders()
      redact({ headers: original })
      expect(original.get('authorization')).toBe('Bearer TEST_TOKEN')
    })

    test('redacts URL query values', () => {
      const out = redact({
        u: new URL('https://api.test/p?token=TEST_TOKEN&q=1')
      })
      expect(out.u).toBeInstanceOf(URL)
      expect(out.u.searchParams.get('token')).toBe('redacted')
      expect(out.u.searchParams.get('q')).toBe('1')
      expect(out.u.href).not.toContain('TEST_TOKEN')
    })

    test('redacts URLSearchParams values', () => {
      const out = redact({ p: new URLSearchParams('password=TEST_PW&x=1') })
      expect(out.p).toBeInstanceOf(URLSearchParams)
      expect(out.p.get('password')).toBe('redacted')
      expect(out.p.get('x')).toBe('1')
    })

    test('redacts Map entries by key name and by value pattern', () => {
      const out = redact({
        m: new Map<unknown, unknown>([
          ['password', 'TEST_PW'],
          ['note', 'mail a@b.co'],
          [1, 'keep']
        ])
      })
      expect(out.m).toBeInstanceOf(Map)
      expect(out.m.get('password')).toBe('[REDACTED]')
      expect(out.m.get('note')).toBe('mail [REDACTED]')
      expect(out.m.get(1)).toBe('keep')
    })

    test('redacts Set members', () => {
      const out = redact({ s: new Set(['a@b.co', 'plain']) })
      expect(out.s).toBeInstanceOf(Set)
      expect([...out.s]).toEqual(['[REDACTED]', 'plain'])
    })

    test('replaces a Map that contains itself without stack overflow', () => {
      const m = new Map<string, unknown>()
      m.set('self', m)
      expect(redact({ m }).m.get('self')).toBe('[Circular]')
    })

    test('masks a URL password whatever its shape', () => {
      const { href } = redact(new URL('https://user:hunter2@db.internal/x'))
      expect(href).not.toContain('hunter2')
      expect(href).toContain('redacted')
    })
  })
})

describe('isSensitiveKey', () => {
  test('matches case/format variants of built-in names', () => {
    expect(isSensitiveKey('Authorization')).toBe(true)
    expect(isSensitiveKey('x_api_key')).toBe(true)
    expect(isSensitiveKey('accessToken')).toBe(true)
  })

  test('does not match on substring (no false positives)', () => {
    expect(isSensitiveKey('tokenizer')).toBe(false)
    expect(isSensitiveKey('sessions')).toBe(false)
  })

  test('answers for extra keys only when they are passed', () => {
    expect(isSensitiveKey('tenant')).toBe(false)
    expect(isSensitiveKey('tenant', ['Tenant'])).toBe(true)
    expect(isSensitiveKey('tenant')).toBe(false)
  })

  test('matches an extra key written in another case style, on every call', () => {
    const extraKeys = ['customer_email']
    for (let call = 0; call < 2; call += 1) {
      expect(isSensitiveKey('customerEmail', extraKeys)).toBe(true)
      expect(isSensitiveKey('Customer-Email', extraKeys)).toBe(true)
      expect(isSensitiveKey('CUSTOMER_EMAIL', extraKeys)).toBe(true)
      expect(isSensitiveKey('customer', extraKeys)).toBe(false)
    }
    expect(
      redact({ customerEmail: 'v', customer: 'x' }, { keys: extraKeys })
    ).toEqual({ customerEmail: '[REDACTED]', customer: 'x' })
  })

  test('matches a name added to the extra keys after the first check', () => {
    const extraKeys = ['tenant']
    expect(isSensitiveKey('accountRef', extraKeys)).toBe(false)
    extraKeys.push('account_ref')
    expect(isSensitiveKey('accountRef', extraKeys)).toBe(true)
    extraKeys.length = 0
    expect(isSensitiveKey('accountRef', extraKeys)).toBe(false)
  })

  test('answers the same after many distinct names', () => {
    const distinctNames = 3000
    for (let index = 0; index < distinctNames; index += 1) {
      expect(isSensitiveKey(`field${index}`)).toBe(false)
    }
    expect(isSensitiveKey('apiKey')).toBe(true)
    expect(isSensitiveKey('field1')).toBe(false)
  })

  test('matches compound password, secret and token names', () => {
    const keys = [
      'newPassword',
      'current_password',
      'password_confirmation',
      'userPassword',
      'apiSecret',
      'secretKey',
      'aws_secret_access_key',
      'authToken',
      'sessionToken',
      'bearerToken',
      'X-CSRF-Token',
      'x-access-token',
      'nextPageToken'
    ]
    for (const key of keys) {
      expect(isSensitiveKey(key)).toBe(true)
    }
  })

  test('matches vendor-prefixed API, access and signing keys and authorization or jwt fields', () => {
    const keys = [
      'x-goog-api-key',
      'stripeApiKey',
      'openai_api_key',
      'accessKey',
      'X-Access-Key',
      'signingKey',
      'x-authorization',
      'jwt',
      'userJwt'
    ]
    for (const key of keys) {
      expect(isSensitiveKey(key)).toBe(true)
    }
  })

  test('does not match bare key compounds that are not credentials', () => {
    const keys = [
      'cache-key',
      'idempotency-key',
      'monkey-key',
      'keyboard',
      'x-request-id',
      'session-count'
    ]
    for (const key of keys) {
      expect(isSensitiveKey(key)).toBe(false)
    }
  })

  test('does not match token counters or other benign compounds', () => {
    const keys = [
      'tokenCount',
      'token_limit',
      'maxTokens',
      'inputTokens',
      'totalTokens',
      'secretariat',
      'passwordless',
      'tokenizer',
      'sessions'
    ]
    for (const key of keys) {
      expect(isSensitiveKey(key)).toBe(false)
    }
  })
})

describe('isSensitiveKey: names that start with an acronym', () => {
  test.each([
    'DBPassword',
    'SMTPPassword',
    'APISecret',
    'JWTSecret',
    'XSRFToken',
    'IDToken',
    'SSHPrivateKey',
    'myAPIKey'
  ])('%s is sensitive', name => {
    expect(isSensitiveKey(name)).toBe(true)
    expect(redact({ [name]: 'not-a-real-secret' })).toEqual({
      [name]: '[REDACTED]'
    })
  })

  test.each([
    'monkey',
    'keyboard',
    'tokenizer',
    'passwordless',
    'IDs',
    'URLPath',
    'userID',
    'APIVersion',
    'CSRFTokenName',
    'Invalid password'
  ])('%s is not sensitive', name => {
    expect(isSensitiveKey(name)).toBe(false)
  })

  test('keeps a boolean or null under such a name', () => {
    expect(redact({ DBPassword: true, JWTSecret: null })).toEqual({
      DBPassword: true,
      JWTSecret: null
    })
  })

  test('matches a redactKeys entry written in another style', () => {
    expect(isSensitiveKey('DBHost', ['db_host'])).toBe(true)
    expect(isSensitiveKey('DBHost', ['db_port'])).toBe(false)
  })

  test.each(['PASSWord', 'SECRet', 'AUTHOrization', 'ApiKEY'])(
    '%s, a name with a run of capitals inside a word, is still sensitive',
    name => {
      expect(redact({ [name]: 'opaque' })).toEqual({ [name]: '[REDACTED]' })
      expect(redact(`https://example.com/x?${name}=opaque`)).not.toContain(
        'opaque'
      )
    }
  )

  test('matches a redactKeys entry that reads as one word in either spelling', () => {
    expect(redact({ dbhost: 'opaque' }, { keys: ['DBHost'] })).toEqual({
      dbhost: '[REDACTED]'
    })
    expect(redact({ DBHost: 'opaque' }, { keys: ['dbhost'] })).toEqual({
      DBHost: '[REDACTED]'
    })
  })
})

describe('isSensitiveKey: numbered names and names joined into one word', () => {
  test.each([
    'password1',
    'password2',
    'newPassword1',
    'password1Confirm',
    'secret2',
    'apiKey2',
    'API_KEY_2',
    'refresh_token_1',
    'cvc2',
    'cvc_2',
    'cvv_2',
    'ssn_2',
    'sig-2',
    'session-1',
    'session_id_2',
    'jsessionid_2',
    'phpsessid_2',
    'cookie_2',
    '__session',
    'token0',
    'invalidtoken',
    'set-cookie_2',
    'card_number_2',
    'credit_card_2',
    'ocp-apim-subscription-key-2',
    'PGPASSWORD',
    'PGPASSWORD2',
    'dbpassword',
    'dbpasswd',
    'accesstoken',
    'authtoken',
    'refreshtoken',
    'idtoken',
    'csrftoken',
    'x-accesstoken',
    'clientsecret',
    'secretkey',
    'privatekey',
    'stripeapikey',
    'user.dbpassword',
    'login[password2]'
  ])('%s is sensitive', name => {
    expect(isSensitiveKey(name)).toBe(true)
    expect(redact({ [name]: 'opaque' })).toEqual({ [name]: '[REDACTED]' })
  })

  test.each([
    'totalTokens',
    'maxTokens',
    'inputTokens',
    'tokens',
    'tokens2',
    'tokenizer',
    'token_count',
    'tokenType',
    'secretary',
    'passwordless',
    'monkey',
    'keyboard',
    'turkey',
    'hockey',
    'idempotencykey',
    'cachekey',
    'publickey',
    'publickey2',
    'design',
    'sha256',
    'cache_key2',
    'http2',
    'oauth2',
    'sha_256',
    'page_2',
    'session-1-page',
    'Invalid password2'
  ])('%s is not sensitive', name => {
    expect(isSensitiveKey(name)).toBe(false)
  })

  test('keeps a boolean under such a name', () => {
    const flags = { hasPassword: true, password2: false }
    expect(redact(flags)).toEqual(flags)
  })

  test('masks such a name in the query of a request URL', () => {
    const out = redactRequest(
      new Request('https://api.example/cb?accesstoken=A1&password2=B2&page=2')
    )
    expect(out.url).toBe(
      'https://api.example/cb?accesstoken=redacted&password2=redacted&page=2'
    )
  })

  test('reads a long name of digits without hanging', () => {
    const name = `${'1'.repeat(200_000)}x`
    const start = performance.now()
    expect(isSensitiveKey(name)).toBe(false)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

describe('isSensitiveKey: signatures and session ids', () => {
  test.each([
    'signature',
    'sig',
    'Signature',
    'X-Amz-Signature',
    'x-amz-signature',
    'X-Goog-Signature',
    'webhookSignature',
    'webhook_signature',
    'sessionid',
    'SESSIONID',
    'jsessionid',
    'JSESSIONID',
    'PHPSESSID',
    'phpsessid'
  ])('%s is sensitive', name => {
    expect(isSensitiveKey(name)).toBe(true)
  })

  test.each([
    'sid',
    'signed',
    'signatureVersion',
    'signature-method',
    'X-Amz-Credential',
    'X-Amz-SignedHeaders',
    'designation',
    'sigma',
    'session_count'
  ])('%s is not sensitive', name => {
    expect(isSensitiveKey(name)).toBe(false)
  })

  test('masks signature and session query values in a request URL', () => {
    const signature = 'ab'.repeat(32)
    const out = redactRequest(
      new Request(
        `https://api.example/download?X-Amz-Signature=${signature}&sig=S1&signature=S2&sessionid=S3&token=T`
      )
    )
    expect(out.url).toBe(
      'https://api.example/download?X-Amz-Signature=redacted&sig=redacted&signature=redacted&sessionid=redacted&token=redacted'
    )
  })
})

describe('buildPinoRedactPaths', () => {
  test('includes bare and nested paths for simple keys, bracket-quoted for hyphenated keys', () => {
    const paths = buildPinoRedactPaths()
    expect(paths).toContain('password')
    expect(paths).toContain('*.password')
    expect(paths).toContain('["x-api-key"]')
  })

  test('includes the signature and session cookie names', () => {
    const paths = buildPinoRedactPaths()
    for (const path of [
      'sig',
      '*.sig',
      'signature',
      'sessionid',
      'jsessionid',
      'phpsessid'
    ]) {
      expect(paths).toContain(path)
    }
  })
})

const sampleJwt =
  'eyJhbGciOiJIUzI1NiIsInR5cCI.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'

describe('redactRequest', () => {
  test('redacts JWT in URL', () => {
    const url = `http://localhost/api?jwt=${sampleJwt}`
    const req = new Request(url)
    const out = redactRequest(req)
    expect(out.url).toContain('jwt=redacted')
    expect(out.url).not.toContain(sampleJwt)
  })

  test('redacts IPv4 in URL host without breaking Request() (no bracket placeholder in host)', () => {
    const req = new Request('http://192.168.1.1:3000/api')
    expect(() => redactRequest(req)).not.toThrow()
    const out = redactRequest(req)
    expect(out.url).toBe('http://redacted:3000/api')
    expect(() => new Request(out.url)).not.toThrow()
  })

  test('redacts 127.0.0.1 host safely', () => {
    const out = redactRequest(new Request('http://127.0.0.1:8080/'))
    expect(out.url).toBe('http://redacted:8080/')
  })

  test('redacts sensitive header values wholly by name, regardless of value pattern', () => {
    const req = new Request('http://localhost/', {
      headers: {
        authorization: `Bearer ${sampleJwt}`,
        'content-type': 'application/json',
        cookie: 'session=xyz'
      }
    })
    const out = redactRequest(req)
    expect(out.headers.get('authorization')).toBe('[REDACTED]')
    expect(out.headers.get('cookie')).toBe('[REDACTED]')
    expect(out.headers.get('content-type')).toBe('application/json')
  })

  test('keeps a request with nothing to redact as it was', () => {
    const req = new Request('http://localhost/plain', {
      headers: { accept: 'text/plain' }
    })
    const out = redactRequest(req)
    expect(out.url).toBe(req.url)
    expect(out.method).toBe(req.method)
    expect([...out.headers]).toEqual([...req.headers])
  })

  test('redacts a header of a request whose body was consumed', async () => {
    const req = new Request('http://localhost/user', {
      body: JSON.stringify({ name: 'alice' }),
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '10.0.0.1'
      },
      method: 'POST'
    })

    await req.text()

    const out = redactRequest(req)
    expect(out.headers.get('x-forwarded-for')).toBe('[REDACTED]')
  })

  test('masks sensitive query parameters by key name while keeping others intact', () => {
    const req = new Request('http://h/p?token=abc123&email=a@b.co&keep=1')
    const out = redactRequest(req)
    expect(out.url).not.toContain('abc123')
    expect(out.url).toContain('email=%5BREDACTED%5D')
    expect(out.url).toContain('keep=1')
  })

  test('masks a vendor-prefixed API key query parameter and keeps the rest', () => {
    const out = redactRequest(new Request('http://h/?x-goog-api-key=abc&q=1'))
    const params = new URL(out.url).searchParams
    expect(params.get('x-goog-api-key')).toBe('redacted')
    expect(params.get('q')).toBe('1')
  })

  test('masks camelCase query parameter names', () => {
    const req = new Request('http://h/p?apiKey=x')
    const out = redactRequest(req)
    expect(out.url).not.toContain('apiKey=x')
    expect(out.url).toContain('apiKey=redacted')
  })

  test('masks a query parameter matching a custom redactKeys entry', () => {
    const req = new Request('http://h/p?promo=SECRET')
    const out = redactRequest(req, { keys: ['promo'] })
    expect(out.url).not.toContain('SECRET')
    expect(out.url).toContain('promo=redacted')
  })

  test('masks every value of a repeated query parameter by pattern', () => {
    const out = redactRequest(
      new Request('http://h/p?to=ok&to=bob@example.com')
    )
    expect(new URL(out.url).searchParams.getAll('to')).toEqual([
      'ok',
      '[REDACTED]'
    ])
  })

  test('masks every value of a repeated sensitive query parameter', () => {
    const out = redactRequest(new Request('http://h/p?apiKey=one&apiKey=two'))
    expect(new URL(out.url).searchParams.getAll('apiKey')).toEqual([
      'redacted',
      'redacted'
    ])
  })

  test('redacts percent-encoded emails in path segments', () => {
    const out = redactRequest(
      new Request('http://h/users/alice%40example.com/orders')
    )
    expect(out.url).not.toContain('alice')
    expect(out.url).not.toContain('example.com')
    expect(out.url).toContain('/users/')
    expect(out.url).toContain('/orders')
    expect(() => new Request(out.url)).not.toThrow()
  })

  test('masks sensitive query keys inside a referer header', () => {
    const req = new Request('http://h/', {
      headers: { referer: 'https://app.example/cb?token=abc&x=1' }
    })
    expect(redactRequest(req).headers.get('referer')).toBe(
      'https://app.example/cb?token=redacted&x=1'
    )
  })

  test.each([
    [
      'location',
      '/callback?token=abc&next=home',
      '/callback?token=redacted&next=home'
    ],
    ['referer', '?api_key=abc', '?api_key=redacted'],
    [
      'content-location',
      '//cdn.example/a?token=abc',
      '//cdn.example/a?token=redacted'
    ],
    ['location', '/cb?token=abc#done', '/cb?token=redacted#done'],
    ['location', '/cb?password-user@example.test=abc', '/cb?redacted=redacted'],
    [
      'location',
      '/cb?token=abc&note=%61%62%63',
      '/cb?token=redacted&note=%61%62%63'
    ],
    ['location', '/cb?to%6Ben=abc', '/cb?to%6Ben=redacted']
  ])('masks sensitive query values in %s: %s', (name, value, expected) => {
    const req = new Request('http://h/', { headers: { [name]: value } })
    expect(redactRequest(req).headers.get(name)).toBe(expected)
  })

  test.each(['/next?page=2&sort=a%20b', '/plain/path'])(
    'keeps an unchanged relative Location as written: %s',
    location => {
      const req = new Request('http://h/', { headers: { location } })
      expect(redactRequest(req).headers.get('location')).toBe(location)
    }
  )

  test('masks a custom query key in a relative Location', () => {
    const req = new Request('http://h/', {
      headers: { location: '/join?invite=abc' }
    })
    expect(
      redactRequest(req, { keys: ['invite'] }).headers.get('location')
    ).toBe('/join?invite=redacted')
  })

  test('masks a query value matched by its key prefix in a relative Location', () => {
    const req = new Request('http://h/', {
      headers: { location: '/cb?ref=abc' }
    })
    const out = redactRequest(req, { patterns: [/(?<=ref=)abc/gu] })
    expect(out.headers.get('location')).toBe('/cb?ref=redacted')
  })

  test('masks an email used as a query key in a relative Referer', () => {
    const req = new Request('http://h/', {
      headers: { referer: '/cb?a@b.co=abc' }
    })
    expect(redactRequest(req).headers.get('referer')).toBe('/cb?redacted=abc')
  })
})

describe('trace and span ids', () => {
  // All digits, Luhn-valid and with a Visa prefix: a span id that reads as a card.
  const cardShapedId = '4111111111111111'
  const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
  const traceparent = `00-${traceId}-${cardShapedId}-01`
  const idKeys = [
    'trace_id',
    'span_id',
    'parent_span_id',
    'traceId',
    'spanId',
    'parentSpanId',
    'traceID',
    'spanID',
    'parentSpanID',
    'TraceID',
    'TRACE_ID'
  ]

  test('keeps a card-shaped id under a trace or span id field', () => {
    for (const key of idKeys) {
      expect(redact({ [key]: cardShapedId })).toEqual({ [key]: cardShapedId })
    }
    expect(redact({ trace_id: traceId })).toEqual({ trace_id: traceId })
  })

  // A 63-bit decimal id that is Luhn-valid with a Visa prefix and length.
  const decimalId = '4827364509182736456'

  test.each([
    'dd.trace_id',
    'dd.span_id',
    'dd.traceId',
    'otel[parent_span_id]',
    'trace.id',
    'span.id',
    'trace.parent.id',
    'span.parent.id',
    'otel.transaction.parent.id',
    'Trace.ID',
    'transaction.trace.id',
    'x-datadog-trace-id',
    'x-datadog-parent-id',
    'X-B3-TraceId',
    'X-B3-ParentSpanId',
    'x-b3-traceid',
    'x-b3-spanid',
    'x-b3-parentspanid'
  ])('keeps a card-shaped id under %s', key => {
    const record = { [key]: decimalId }
    expect(redact(record)).toEqual(record)
    expect(redact({ [key]: cardShapedId })).toEqual({ [key]: cardShapedId })
    expect(redact(record, { keys: [key] })).toEqual({ [key]: '[REDACTED]' })
    expect(redact(record, { patterns: [/^4827/gu] })).toEqual({
      [key]: `[REDACTED]${decimalId.slice(4)}`
    })
  })

  test('keeps a card-shaped id in a vendor trace header', () => {
    const headers = {
      'x-b3-spanid': cardShapedId,
      'x-datadog-trace-id': decimalId
    }
    const out = redactRequest(new Request('http://h/', { headers })).headers
    expect(Object.fromEntries(out)).toEqual(headers)
  })

  test.each([
    'order.id',
    'user.id',
    'payment.trace',
    'trace.card',
    'trace_id.number',
    'mytrace.id',
    'x-trace-ref',
    'x-b3-sampled',
    'parent.id',
    'comment.parent.id',
    'mytrace.parent.id',
    'trace_parent.id',
    'parent_id',
    'trace.parent_id'
  ])('masks a card number under %s', key => {
    for (const card of [decimalId, cardShapedId]) {
      expect(redact({ [key]: card })).toEqual({ [key]: '[REDACTED]' })
    }
  })

  test('keeps a traceparent whose span id reads as a card', () => {
    for (const key of [
      'traceparent',
      'traceParent',
      'trace_parent',
      'TRACEparent'
    ]) {
      expect(redact({ [key]: traceparent })).toEqual({ [key]: traceparent })
    }
    const request = new Request('http://h/', { headers: { traceparent } })
    expect(redactRequest(request).headers.get('traceparent')).toBe(traceparent)
  })

  test('masks a bare card-shaped id under traceparent', () => {
    expect(redact({ traceparent: cardShapedId })).toEqual({
      traceparent: '[REDACTED]'
    })
    const request = new Request('http://h/', {
      headers: { traceparent: cardShapedId }
    })
    expect(redactRequest(request).headers.get('traceparent')).toBe('[REDACTED]')
  })

  test('keeps an id field in a Map and on an error', () => {
    const map = redact(new Map([['span_id', cardShapedId]]))
    expect(map.get('span_id')).toBe(cardShapedId)
    const error = redact(
      Object.assign(new Error('boom'), { span_id: cardShapedId })
    )
    expect(error.span_id).toBe(cardShapedId)
  })

  test('masks the same value under another field', () => {
    expect(
      redact({ note: cardShapedId, traceparent_note: traceparent })
    ).toEqual({
      note: '[REDACTED]',
      traceparent_note: `00-${traceId}-[REDACTED]-01`
    })
  })

  test('masks a value under an id field that is not shaped like an id', () => {
    expect(
      redact({
        span_id: 'card 4111 1111 1111 1111',
        traceparent: `${traceparent} ${cardShapedId}`
      })
    ).toEqual({
      span_id: 'card [REDACTED]',
      traceparent: `00-${traceId}-[REDACTED]-01 [REDACTED]`
    })
  })

  test("applies the caller's redactKeys and redactPatterns to an id", () => {
    expect(redact({ span_id: cardShapedId }, { keys: ['span_id'] })).toEqual({
      span_id: '[REDACTED]'
    })
    expect(
      redact({ span_id: cardShapedId }, { patterns: [/^4111/gu] })
    ).toEqual({ span_id: '[REDACTED]111111111111' })
    const request = new Request('http://h/', { headers: { traceparent } })
    expect(
      redactRequest(request, { patterns: [/-01$/gu] }).headers.get(
        'traceparent'
      )
    ).toBe(`00-${traceId}-${cardShapedId}[REDACTED]`)
  })
})

const redactedMessage = (text: string, keys?: readonly string[]): string =>
  redact(new Error(text), { keys }).message

describe('secret names in error text', () => {
  test.each([
    ['password=opaque', 'password=[REDACTED]'],
    [
      'invalid dsn host=db user=app password=opaque sslmode=off',
      'invalid dsn host=db user=app password=[REDACTED] sslmode=off'
    ],
    ['dsn password = opaque', 'dsn password = [REDACTED]'],
    [
      'host = db password = opaque port = 5432',
      'host = db password = [REDACTED] port = 5432'
    ],
    [
      'login password = 0paque was rejected',
      'login password = [REDACTED] was rejected'
    ],
    ['User{name=x, password=opaque}', 'User{name=x, password=[REDACTED]}'],
    ['connect(token=opaque) failed', 'connect(token=[REDACTED]) failed'],
    ['bad flag "--password=opaque"', 'bad flag "--password=[REDACTED]"'],
    ["pair 'secret=opaque' refused", "pair 'secret=[REDACTED]' refused"],
    ['host=db password= port=5432', 'host=db password= port=5432'],
    ['password="a b, c" next', 'password="[REDACTED]" next'],
    [String.raw`password='a\' b' next`, "password='[REDACTED]' next"],
    [
      String.raw`{"dsn":"password=\"a b\" port=1"}`,
      String.raw`{"dsn":"password=\"[REDACTED]\" port=1"}`
    ],
    ['password="a b\nat x', 'password="[REDACTED]\nat x'],
    [
      'Server=db;User Id=sa;Password="a; b";Encrypt=true',
      'Server=db;User Id=sa;Password="[REDACTED]";Encrypt=true'
    ],
    [
      "Server=db;Password='a b';Encrypt=true",
      "Server=db;Password=[REDACTED]';Encrypt=true"
    ],
    ['Server=db;Password = "a b";', 'Server=db;Password = "[REDACTED]";'],
    [
      '/x?page=2&token="a b"&sort=up failed',
      '/x?page=2&token="[REDACTED]"&sort=up failed'
    ],
    [
      'GET /page;jsessionid=opaque/next?token=a,b#top failed',
      'GET /page;jsessionid=[REDACTED]/next?token=[REDACTED]#top failed'
    ],
    ["password=':opaque' port=1", "password='[REDACTED]' port=1"],
    ['password=nullable token=$1x', 'password=[REDACTED] token=[REDACTED]'],
    ['password=nonesuch token=nil1', 'password=[REDACTED] token=[REDACTED]']
  ])('masks the value in %s', (text, masked) => {
    expect(redactedMessage(text)).toBe(masked)
  })

  test.each([
    String.raw`{"body":"{\"dsn\":\"host=db password=opaque\",\"b\":1}"}`,
    String.raw`{"body":"{\"body\":\"{\\\"dsn\\\":\\\"password=opaque\\\",\\\"b\\\":1}\"}"}`
  ])('leaves %s valid JSON', text => {
    const masked = redactedMessage(text)
    expect(masked).toBe(text.replace('opaque', '[REDACTED]'))
    expect(() => JSON.parse(masked)).not.toThrow()
  })

  test.each([
    [
      'upstream 400 body: {"client_secret":"opaque","page":"2"}',
      'upstream 400 body: {"client_secret":"[REDACTED]","page":"2"}'
    ],
    ['{ "password" : "a, \\" b" }', '{ "password" : "[REDACTED]" }'],
    [
      String.raw`{"password":"ends in a slash\\","page":"2"}`,
      '{"password":"[REDACTED]","page":"2"}'
    ],
    [
      String.raw`{"body":"{\"token\":\"a \\\" b\",\"page\":\"2\"}"}`,
      String.raw`{"body":"{\"token\":\"[REDACTED]\",\"page\":\"2\"}"}`
    ],
    [
      String.raw`{"body":"{\"token\":\"cut"}`,
      String.raw`{"body":"{\"token\":\"[REDACTED]"}`
    ],
    ['cut short: {"token":"opa', 'cut short: {"token":"[REDACTED]'],
    ['{"token":""}', '{"token":""}']
  ])('masks the JSON value in %s', (text, masked) => {
    expect(redactedMessage(text)).toBe(masked)
  })

  test.each([
    'GET "/cb?token=" failed: 502 upstream unreachable',
    'failed to load "/cb?token=". Try again',
    'failed to load "/cb?token="',
    'fetch("http://x/cb?token=") failed with status 502',
    "can't open '--password=' or the file next to it",
    'don\'t\nGET "/cb?token=" failed: 502',
    '{"dsn":"host=db password=","port":5432,"code":"E1"}',
    String.raw`{"body":"{\"dsn\":\"host=db password=\",\"port\":5432}","code":"E1"}`,
    'set "a=1" and "token = " and "secret=" to a value'
  ])('ends an empty value at the quote around it in %s', text => {
    expect(redactedMessage(text)).toBe(text)
  })

  test.each([
    ["can't connect: password='a b'", "can't connect: password='[REDACTED]'"],
    [
      'the "db" said password=" a b" is wrong',
      'the "db" said password="[REDACTED]" is wrong'
    ],
    ['pipe "a password="b c" failed', 'pipe "a password="[REDACTED]" failed'],
    [
      'GET "/cb?token=" with password="a b"',
      'GET "/cb?token=" with password="[REDACTED]"'
    ]
  ])('still masks the quoted value in %s', (text, masked) => {
    expect(redactedMessage(text)).toBe(masked)
  })

  test.each([
    [
      'password=a,bREST {"secret":"x&y"}',
      'password=[REDACTED] {"secret":"[REDACTED]"}'
    ],
    [
      '{"token":"a?b"};secret=x/REST',
      '{"token":"[REDACTED]"};secret=[REDACTED]'
    ],
    [
      `{"secret":"a password='b"} token=c {"note":"it' s"}`,
      `{"secret":"[REDACTED]"} token=[REDACTED] {"note":"it' s"}`
    ],
    [
      String.raw`{"body":"{\"secret\":\"/a?token=b\"}"}`,
      String.raw`{"body":"{\"secret\":\"[REDACTED]\"}"}`
    ]
  ])(
    'reads JSON, query and pair names from the same text in %s',
    (text, masked) => {
      expect(redactedMessage(text)).toBe(masked)
    }
  )

  test.each([
    'password: must be at least 8 characters',
    'invalid token = expected ")"',
    'invalid token = expected identifier',
    'Unexpected token < in JSON',
    'secret is required',
    'token expired',
    '{"hasPassword":true}',
    '{"token":null}',
    'if (token === undefined)',
    'if (token == null)',
    'token => token.id',
    'at check (/app/token=1/x.ts:3:9)',
    'maxTokens=5 cache_key="a b" {"publickey":"p"}',
    'SET password = $1, token = $2 WHERE session_id = $3',
    'SET password=:password, token = :new_token',
    'hasPassword=true, token=null, secret = undefined, mfaToken = FALSE',
    'password=None port=5432, token = nil'
  ])('keeps %s', text => {
    expect(redactedMessage(text)).toBe(text)
  })

  test('masks a name listed in redactKeys whatever its value is', () => {
    expect(redactedMessage('tenant=null token=null', ['tenant'])).toBe(
      'tenant=[REDACTED] token=null'
    )
  })

  test('masks a name listed in redactKeys', () => {
    expect(
      redactedMessage('tenant=acme {"accountRef":"a 1"}', [
        'tenant',
        'account_ref'
      ])
    ).toBe('tenant=[REDACTED] {"accountRef":"[REDACTED]"}')
  })

  test('masks the message and the stack of an Error at any depth', () => {
    const cause = new Error('dsn password=opaque')
    const out = redact({
      context: { failure: new Error('outer', { cause }) }
    }).context.failure.cause as Error
    expect(out.message).toBe('dsn password=[REDACTED]')
    expect(out.stack).toContain('dsn password=[REDACTED]')
    expect(out.stack).not.toContain('opaque')
  })

  test('masks a normalised error, its causes and the message of its line', () => {
    const text = 'dsn password=opaque'
    const masked = 'dsn password=[REDACTED]'
    expect(
      redact({
        error: {
          cause: { cause: text, message: text, name: 'Error' },
          message: text,
          name: 'Error',
          stack: `Error: ${text}\n    at x (/app/token=1/x.ts:3:9)`,
          value: text
        },
        message: `WebSocket failed: ${text}`,
        status: 500
      })
    ).toEqual({
      error: {
        cause: { cause: masked, message: masked, name: 'Error' },
        message: masked,
        name: 'Error',
        stack: `Error: ${masked}\n    at x (/app/token=1/x.ts:3:9)`,
        value: masked
      },
      message: `WebSocket failed: ${masked}`,
      status: 500
    })
  })

  test('masks a string cause and a boxed message', () => {
    const { failure } = redact({
      failure: new Error('outer', { cause: 'dsn password=opaque' })
    })
    expect(failure.cause).toBe('dsn password=[REDACTED]')
    expect(
      redact<unknown>({ error: { message: new Object('password=opaque') } })
    ).toEqual({ error: { message: 'password=[REDACTED]' } })
  })

  test.each<[key: string, value: unknown, masked: unknown]>([
    ['error', 'password=opaque', 'password=[REDACTED]'],
    ['err', { message: 'token=a' }, { message: 'token=[REDACTED]' }]
  ])('masks context.%s and the message of its line', (key, value, masked) => {
    expect(
      redact<unknown>({
        context: { [key]: value, note: 'token=opaque' },
        message: 'failed: password=opaque'
      })
    ).toEqual({
      context: { [key]: masked, note: 'token=opaque' },
      message: 'failed: password=[REDACTED]'
    })
  })

  test('masks the message of a line with an Error under any context key', () => {
    const { context, message } = redact({
      context: { failure: new Error('password=opaque') },
      message: 'failed: password=opaque'
    })
    expect(context.failure.message).toBe('password=[REDACTED]')
    expect(message).toBe('failed: password=[REDACTED]')
  })

  test('masks the message of a line whose context cannot be read', () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(
      redact({ context: proxy, message: 'failed: password=opaque' }).message
    ).toBe('failed: password=[REDACTED]')
  })

  test('keeps an ordinary message and a context value as they are', () => {
    const line = {
      context: {
        error: undefined,
        job: { error: 'token=opaque', message: 'a password=opaque' },
        note: 'token=opaque'
      },
      message: 'retry with password=opaque'
    }
    expect(redact(line)).toBe(line)
    expect(redactString('retry with password=opaque')).toBe(
      'retry with password=opaque'
    )
  })

  test('stays linear on long runs of pair-shaped text', () => {
    const size = 200_000
    const fill = (unit: string): string =>
      unit.repeat(Math.ceil(size / unit.length))
    for (const text of [
      fill('a='),
      fill('"a":"'),
      fill(' '),
      fill('token='),
      fill('token = a '),
      `token${fill(' ')}`,
      `token="${fill('token=\\"')}`,
      `"token":"${fill('\\')}`,
      fill('\\'),
      fill('คำ'),
      `password="${fill('a')}`,
      `token=${fill('\\')}"`,
      `token=:${fill('a')}ก`,
      fill(';token="'),
      fill('"token="'),
      fill('"token=",'),
      fill('{"token":"a password="},'),
      `"token="${fill('\\')}`,
      fill(String.raw`\"token=\",`),
      `;token='${fill('คำ')}`
    ]) {
      const error = new Error('x')
      error.message = text
      error.stack = ''
      const start = performance.now()
      redact(error)
      expect(performance.now() - start).toBeLessThan(1000)
    }
  })
})

describe('error.cause redaction', () => {
  test('preserves and redacts error.cause instead of dropping it', () => {
    const outer = new Error('outer', { cause: new Error('a@b.co') })
    const result = redact({ error: outer }) as {
      error: Error & { cause?: Error }
    }
    expect(result.error.cause).toBeDefined()
    expect((result.error.cause as Error).message).toBe('[REDACTED]')
  })

  test('redacts a nested cause chain of depth 3', () => {
    const root = new Error('root: r@x.com')
    const mid = new Error('mid: m@x.com', { cause: root })
    const top = new Error('top: t@x.com', { cause: mid })
    const result = redact(top) as Error & { cause?: Error & { cause?: Error } }
    expect(result.message).toBe('top: [REDACTED]')
    expect(result.cause?.message).toBe('mid: [REDACTED]')
    expect(result.cause?.cause?.message).toBe('root: [REDACTED]')
  })

  test('does not loop on a self-referential cause', () => {
    const err = new Error('self') as Error & { cause?: unknown }
    err.cause = err
    const result = redact(err) as Error & { cause?: unknown }
    expect(result.cause).toBe('[Circular]')
  })

  test('cause stays non-enumerable on the redacted error, matching the original', () => {
    const outer = new Error('outer', { cause: new Error('inner') })
    const result = redact(outer) as Error
    expect(Object.propertyIsEnumerable.call(result, 'cause')).toBe(false)
  })

  test('preserves HttpError.internal as non-enumerable after redaction', () => {
    const err = new HttpError(500, 'boom', { internal: { note: 'x@y.com' } })
    const result = redact(err) as HttpError
    expect(Object.propertyIsEnumerable.call(result, 'internal')).toBe(false)
    expect(result.internal).toEqual({ note: '[REDACTED]' })
  })
})

describe('IPv4/IPv6 redaction precision', () => {
  test('does not mistake a dotted version string for an IPv4 address', () => {
    expect(redactString('Chrome/120.0.0.0 Safari/537.36')).toBe(
      'Chrome/120.0.0.0 Safari/537.36'
    )
    expect(redactString('v1.2.3.4')).toBe('v1.2.3.4')
  })

  test('still redacts real IPv4 addresses', () => {
    expect(redactString('IP is 192.168.1.1')).toBe('IP is [REDACTED]')
    expect(redactString('0.0.0.0')).toBe('[REDACTED]')
  })

  test.each([
    [
      'fetch http://10.0.0.5:3000/x failed; peer 10.0.0.5',
      'fetch http://[REDACTED]:3000/x failed; peer [REDACTED]'
    ],
    ['GET https://10.0.0.5', 'GET https://[REDACTED]'],
    ['redis://ops@10.0.0.5:6379', 'redis://ops@[REDACTED]:6379'],
    ['redis://:p@ss@10.0.0.5:6379', 'redis://:[REDACTED]@[REDACTED]:6379']
  ])('redacts the IPv4 host of a URL in %s', (text, masked) => {
    expect(redactString(text)).toBe(masked)
  })

  test.each([
    'Chrome/120.0.0.0',
    '/v/1.2.3.4',
    'node/10.0.0.1',
    'https://cdn.example/lib/1.2.3.4/x.js',
    'file:///opt/1.2.3.4/x',
    'http://1.2.3.4.example/x'
  ])('keeps the version in %s', text => {
    expect(redactString(text)).toBe(text)
  })

  test('does not redact an out-of-range octet run', () => {
    expect(redactString('999.999.999.999')).toBe('999.999.999.999')
  })

  test('redacts IPv6 addresses', () => {
    expect(redactString('2001:db8::1')).toBe('[REDACTED]')
    expect(redactString('fe80:0:0:0:202:b3ff:fe1e:8329')).toBe('[REDACTED]')
    expect(redactString('::1')).toBe('[REDACTED]')
  })

  test('does not mistake a plain hex word for IPv6', () => {
    expect(redactString('deadbeef')).toBe('deadbeef')
  })

  test('does not mistake a clock time for IPv6', () => {
    expect(redactString('job ran at 12:30:45 today')).toBe(
      'job ran at 12:30:45 today'
    )
    expect(redactString('took 00:01:23.456')).toBe('took 00:01:23.456')
    expect(redactString('ratio 3:2:1')).toBe('ratio 3:2:1')
  })

  test('does not mistake a MAC address for IPv6', () => {
    expect(redactString('aa:bb:cc:dd:ee:ff')).toBe('aa:bb:cc:dd:ee:ff')
  })

  test('IPv6 redaction does not hang on adversarial input', () => {
    const input = `${'f:'.repeat(50_000)}1`
    const start = performance.now()
    redactString(input)
    expect(performance.now() - start).toBeLessThan(500)
  })
})

const throwingTrap = (): never => {
  throw new Error('trap')
}

describe('values that cannot be read', () => {
  test('replaces only the field whose getter throws', () => {
    const out = redact({
      a: {
        get b(): string {
          throw new Error('g')
        }
      },
      c: 'x'
    })
    expect(JSON.stringify(out)).toBe('{"a":{"b":"[Unserializable]"},"c":"x"}')
  })

  test('replaces a Proxy whose ownKeys or get trap throws', () => {
    expect(redact({ p: new Proxy({}, { ownKeys: throwingTrap }) })).toEqual({
      p: '[Unserializable]'
    })
    expect(redact({ p: new Proxy({}, { get: throwingTrap }) })).toEqual({
      p: '[Unserializable]'
    })
  })

  test('redacts what an own getter on an Error returns', () => {
    const error = new Error('x')
    Object.defineProperty(error, 'detail', {
      enumerable: true,
      get: () => 'mail me at someone@example.com'
    })
    expect((redact(error) as unknown as { detail: string }).detail).toBe(
      'mail me at [REDACTED]'
    )
  })

  test('keeps the error when an own getter on it throws', () => {
    const error = new Error('x')
    Object.defineProperty(error, 'detail', {
      enumerable: true,
      get: throwingTrap
    })
    let result: unknown
    expect(() => {
      result = redact(error)
    }).not.toThrow()
    expect((result as { detail: string }).detail).toBe('[Unserializable]')
  })
})
