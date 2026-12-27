import { describe, expect, mock, setSystemTime, test } from 'bun:test'
import path from 'node:path'
import { inspect } from 'node:util'
import {
  createBatchQueue,
  createHttpTransport,
  defaultBody,
  flattenMeta,
  getPath,
  idValue,
  postWithRetry,
  resolveEndpoint,
  resolveRetryDelay,
  snapshotMeta,
  stripTrailingSlashes,
  USER_ID_PATH
} from '../../src/adapters/shared'
import type {
  BatchTransportOptions,
  HttpTransportInput,
  LogEntry
} from '../../src/adapters/shared'
import { createDatadogTransport } from '../../src/datadog'
import type { LogDetails } from '../../src/interfaces'
import { createLogger } from '../../src/logger'
import { createLokiTransport } from '../../src/loki'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { spyConsole } from '../_helpers/console'
import { runScript } from '../_helpers/run-script'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'
import { stubFetch } from './helpers'

const packageRoot = path.join(import.meta.dir, '..', '..')
const MAX_EXIT_MS = 5000
/** How long the adapters wait for a backend before a process exits. */
const EXIT_SEND_MS = 5000
/** Ends the endless error body so an unbounded read fails the test instead of exhausting memory. */
const MAX_TEST_PULLS = 256

interface Deferred {
  promise: Promise<void>
  resolve: () => void
}

const deferred = (): Deferred => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  return { promise, resolve }
}

/** Lets pending promise callbacks and the 5 ms flush timer run. */
const settle = (): Promise<void> => sleep(10)

const entry = (overrides: Partial<LogEntry> = {}): LogEntry => ({
  level: 'INFO',
  message: 'hello',
  meta: {},
  timestamp: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides
})

describe('snapshotMeta', () => {
  test('copies the values and leaves the original untouched', () => {
    const cart = { total: 1 }
    const copy = snapshotMeta({ context: { cart } })
    cart.total = 2
    expect(copy).toEqual({ context: { cart: { total: 1 } } })
    expect(getPath(copy, 'context.cart')).not.toBe(cart)
  })

  test('writes BigInts as strings and ancestors as [Circular]', () => {
    const node: Record<string, unknown> = { id: 1n }
    node.self = node
    expect(snapshotMeta({ node })).toEqual({
      node: { id: '1', self: '[Circular]' }
    })
  })

  test('replaces only the field whose toJSON throws', () => {
    const meta = {
      bad: {
        toJSON: () => {
          throw new Error('x')
        }
      },
      ok: 1
    }
    expect(snapshotMeta(meta)).toEqual({ bad: '[Unserializable]', ok: 1 })
  })

  test('replaces only the value whose getter throws, at any depth', () => {
    const meta = {
      a: {
        get b() {
          throw new Error('g')
        }
      },
      c: true
    }
    expect(snapshotMeta(meta)).toEqual({
      a: { b: '[Unserializable]' },
      c: true
    })
  })

  test('omits fields JSON cannot carry', () => {
    const meta = {
      fn: () => {},
      kept: 'x',
      missing: undefined,
      sym: Symbol('s')
    }
    expect(snapshotMeta(meta)).toStrictEqual({ kept: 'x' })
  })

  test('turns a Date into its ISO string', () => {
    expect(snapshotMeta({ at: new Date('2026-01-01T00:00:00.000Z') })).toEqual({
      at: '2026-01-01T00:00:00.000Z'
    })
  })

  test('keeps an Error, a Map and a Set in the copy', () => {
    expect(
      snapshotMeta({
        cause: new Error('connection reset'),
        tags: new Set(['a'])
      })
    ).toEqual({
      cause: { message: 'connection reset', name: 'Error' },
      tags: ['a']
    })
  })
})

describe('flattenMeta', () => {
  test('flattens nested objects into dot-notation keys', () => {
    const flat = flattenMeta({
      context: { requestId: 'abc', user: { id: 7 } },
      durationMs: 1.5,
      request: { method: 'GET', url: 'http://x/y' },
      status: 200
    })
    expect(flat).toEqual({
      'context.requestId': 'abc',
      'context.user.id': 7,
      durationMs: 1.5,
      'request.method': 'GET',
      'request.url': 'http://x/y',
      status: 200
    })
  })

  test('stringifies arrays and objects beyond the depth limit', () => {
    const flat = flattenMeta({
      a: { b: { c: { d: { e: 1 } } } },
      tags: ['x', 'y']
    })
    expect(flat['a.b.c']).toBe('{"d":{"e":1}}')
    expect(flat.tags).toBe('["x","y"]')
  })

  test('skips null and undefined values', () => {
    expect(flattenMeta({ a: null, b: undefined, c: 0 })).toEqual({ c: 0 })
  })

  test('serializes a nested BigInt and a nested cycle instead of [object Object]', () => {
    expect(flattenMeta({ rows: [{ id: 1n }] })).toEqual({
      rows: '[{"id":"1"}]'
    })
    const node: Record<string, unknown> = {}
    node.self = node
    expect(flattenMeta({ deep: { a: { b: [node] } } })['deep.a.b']).toBe(
      '[{"self":"[Circular]"}]'
    )
  })

  test('keeps a key named __proto__ as an own field', () => {
    const flat = flattenMeta(
      JSON.parse('{"a":1,"__proto__":"x","b":{"__proto__":"y"}}')
    )
    expect(Object.keys(flat).toSorted()).toEqual([
      '__proto__',
      'a',
      'b.__proto__'
    ])
    expect(Object.getOwnPropertyDescriptor(flat, '__proto__')?.value).toBe('x')
    expect(Object.getPrototypeOf(flat)).toBe(Object.prototype)
    expect(JSON.stringify(flat)).toContain('"__proto__":"x"')
  })
})

describe('getPath', () => {
  test('resolves dot-notation paths', () => {
    expect(getPath({ context: { userId: 'u1' } }, 'context.userId')).toBe('u1')
  })

  test('returns undefined for missing segments', () => {
    expect(getPath({ context: 'oops' }, 'context.userId')).toBeUndefined()
  })
})

describe('idValue', () => {
  test('a user id that redaction masked is no id', () => {
    let seen: Record<string, unknown> | undefined
    const logger = createLogger({
      config: {
        autoRedact: true,
        disableInternalLogger: true,
        redactKeys: ['userId'],
        transports: [
          {
            log: (_level, _message, meta) => {
              seen = meta
            }
          }
        ]
      }
    })

    logger.info(new Request('http://localhost/a'), 'hi', { userId: 'u-42' })

    expect(getPath(seen ?? {}, USER_ID_PATH)).toBe('[REDACTED]')
    expect(idValue(getPath(seen ?? {}, USER_ID_PATH))).toBeUndefined()
  })

  test('a partly masked id is no id, and other ids still are', () => {
    expect(idValue('cust-[REDACTED]')).toBeUndefined()
    expect(idValue('user-42')).toBe('user-42')
    expect(idValue(42)).toBe('42')
    expect(idValue('')).toBeUndefined()
  })
})

describe('defaultBody', () => {
  test('prefers the log message', () => {
    expect(defaultBody(entry({ message: 'custom' }))).toBe('custom')
  })

  test('falls back to method and path for access logs', () => {
    const accessLog = entry({
      message: '',
      meta: { request: { method: 'GET', url: 'http://localhost/users?q=1' } }
    })
    expect(defaultBody(accessLog)).toBe('GET /users')
  })

  test("gives a job's name as written, not as a URL parser rewrites it", () => {
    const jobLine = entry({
      message: '',
      meta: {
        request: { method: 'JOB', url: 'http://logixlysia.local/a b/../c?d' }
      }
    })
    expect(defaultBody(jobLine)).toBe('JOB /a b/../c?d')
  })

  test('falls back to the level when nothing else is available', () => {
    expect(defaultBody(entry({ message: '' }))).toBe('INFO')
  })
})

describe('stripTrailingSlashes', () => {
  test('removes trailing slashes only', () => {
    expect(stripTrailingSlashes('https://api.example.com///')).toBe(
      'https://api.example.com'
    )
    expect(stripTrailingSlashes('https://api.example.com')).toBe(
      'https://api.example.com'
    )
  })
})

describe('resolveEndpoint', () => {
  test('returns a well-formed URL unchanged', () => {
    expect(resolveEndpoint('Test', 'https://a.example/v1/x')).toBe(
      'https://a.example/v1/x'
    )
  })

  test('throws with the adapter name for an unparsable URL', () => {
    expect(() => resolveEndpoint('Test', 'not a url')).toThrow(
      "[logixlysia] Test transport: invalid endpoint URL 'not a url'"
    )
  })

  test('does not echo credentials from an unparsable URL', () => {
    const cases = [
      { input: 'http://user:hunter2@bad host/ingest', secret: 'hunter2' },
      // The `/` ends the authority early, so the parser fails on port `abc`.
      { input: 'https://user:abc/def@host/ingest', secret: 'abc/def' },
      { input: 'http://user:p@ss@bad host/x', secret: 'p@ss' }
    ]
    for (const { input, secret } of cases) {
      let thrown: Error | undefined
      try {
        resolveEndpoint('Axiom', input)
      } catch (error) {
        thrown = error as Error
      }
      expect(thrown).toBeDefined()
      expect(thrown?.message).not.toContain(secret)
      expect(thrown?.message).toContain('<redacted>@')
      expect(Bun.inspect(thrown)).not.toContain(secret)
    }
  })

  test('does not echo the query or fragment of an unparsable URL', () => {
    const cases = [
      {
        input: 'ingest.example.com/v1?api_key=SECRETVALUE',
        kept: 'ingest.example.com/v1?<redacted>',
        secrets: ['SECRETVALUE']
      },
      {
        input: 'ingest.example.com/v1#token=SECRETVALUE',
        kept: 'ingest.example.com/v1#<redacted>',
        secrets: ['SECRETVALUE']
      },
      {
        input: 'http://user:pw@exa mple.com/p?k=SECRETVALUE',
        kept: 'http://<redacted>@exa mple.com/p?<redacted>',
        secrets: ['pw', 'SECRETVALUE']
      },
      // An `@` after the mark leaves the end of the userinfo unknown.
      {
        input: 'https://bad host/v1?email=a@example.com&api_key=TEST_TOKEN',
        kept: 'https://<redacted>',
        secrets: ['TEST_TOKEN', 'example.com&']
      },
      {
        input: 'http://user:p?ss@exa mple.com/x',
        kept: 'http://<redacted>',
        secrets: ['p?ss', 'ss@']
      },
      {
        input: 'ingest.example.com/v1?api_key=K#frag@x',
        kept: '<redacted>',
        secrets: ['K']
      },
      {
        input: '//user:hunter2@logs.example.com/v1',
        kept: '<redacted>@logs.example.com/v1',
        secrets: ['hunter2', 'user']
      },
      {
        input: 'api_user:hunter2@bad host/v1',
        kept: '<redacted>@bad host/v1',
        secrets: ['hunter2']
      },
      {
        input: '//user:hunter2@bad host/v1?k=SECRETVALUE',
        kept: '<redacted>@bad host/v1?<redacted>',
        secrets: ['hunter2', 'SECRETVALUE']
      },
      // A line break inside the userinfo does not end the mask.
      {
        input: 'http://user:p@ss\nmore@bad host/v1',
        kept: 'http://<redacted>@bad host/v1',
        secrets: ['p@ss', 'more']
      }
    ]
    for (const { input, kept, secrets } of cases) {
      let thrown: Error | undefined
      try {
        resolveEndpoint('x', input)
      } catch (error) {
        thrown = error as Error
      }
      expect(thrown?.message).toBe(
        `[logixlysia] x transport: invalid endpoint URL '${kept}'`
      )
      for (const secret of secrets) {
        expect(thrown?.message).not.toContain(secret)
      }
    }
  })

  test('throws for a non-http(s) protocol', () => {
    expect(() => resolveEndpoint('Test', 'ftp://a.example/x')).toThrow(
      'http or https'
    )
  })
})

const sendToEndpoint = async (
  url: string,
  headers: Record<string, string> = {}
) => {
  const stub = stubFetch()
  try {
    const transport = createHttpTransport({
      body: entries => JSON.stringify(entries),
      headers,
      name: 'test',
      options: { flushIntervalMs: 60_000, retries: 0 },
      url
    })
    transport.log('INFO', 'hi')
    await transport.flush()
    return stub.calls[0]
  } finally {
    stub.restore()
  }
}

interface SentTimestamp {
  after: number
  before: number
  timestamp: Date | undefined
}

const timestampSent = async (details?: LogDetails): Promise<SentTimestamp> => {
  const stub = stubFetch()
  let timestamp: Date | undefined
  let before = 0
  let after = 0
  try {
    const transport = createHttpTransport({
      body: entries => {
        timestamp = entries[0]?.timestamp
        return '{}'
      },
      headers: {},
      name: 'test',
      options: { flushIntervalMs: 60_000, retries: 0 },
      url: 'https://logs.example.com/ingest'
    })
    before = Date.now()
    transport.log('INFO', 'x', {}, details)
    after = Date.now()
    await transport.flush()
  } finally {
    stub.restore()
  }
  return { after, before, timestamp }
}

describe('the entry timestamp', () => {
  test('is the time the record was logged when the caller passes one', async () => {
    const time = new Date('2020-01-02T03:04:05.000Z')
    const { timestamp } = await timestampSent({ time })
    expect(timestamp).toEqual(time)
  })

  test('is the moment of the call when the caller passes none', async () => {
    const { after, before, timestamp } = await timestampSent()
    expect(timestamp).toBeInstanceOf(Date)
    expect(timestamp?.getTime()).toBeGreaterThanOrEqual(before)
    expect(timestamp?.getTime()).toBeLessThanOrEqual(after)
  })
})

describe('endpoint credentials', () => {
  test('sends URL credentials as Basic auth and not in the URL', async () => {
    const call = await sendToEndpoint(
      'https://alice:pa55word@ingest.example/v1'
    )
    expect(call?.url).toBe('https://ingest.example/v1')
    expect(call?.headers.authorization).toBe(
      `Basic ${Buffer.from('alice:pa55word').toString('base64')}`
    )
  })

  test('decodes percent-encoded credentials', async () => {
    const call = await sendToEndpoint('https://al%40ice:p%3Ass@ingest.example/')
    expect(call?.headers.authorization).toBe(
      `Basic ${Buffer.from('al@ice:p:ss').toString('base64')}`
    )
  })

  test('a user name without a password', async () => {
    const call = await sendToEndpoint('https://token@ingest.example/')
    expect(call?.headers.authorization).toBe(
      `Basic ${Buffer.from('token:').toString('base64')}`
    )
    expect(call?.url).not.toContain('@')
  })

  test('an Authorization header the adapter set wins', async () => {
    const call = await sendToEndpoint(
      'https://alice:pa55word@ingest.example/v1',
      {
        Authorization: 'Bearer abc'
      }
    )
    expect(call?.headers.authorization).toBe('Bearer abc')
    expect(call?.url).toBe('https://ingest.example/v1')
  })

  test('a URL without credentials sends no Authorization header', async () => {
    const call = await sendToEndpoint('https://ingest.example/v1')
    expect(call?.headers.authorization).toBeUndefined()
    expect(call?.url).toBe('https://ingest.example/v1')
  })

  test('a URL without credentials works without a headers property', async () => {
    const stub = stubFetch()
    try {
      const input = {
        body: (entries: LogEntry[]) => JSON.stringify(entries),
        name: 'test',
        options: { flushIntervalMs: 60_000, retries: 0 },
        url: 'https://ingest.example/v1'
      } as never
      expect(() => createHttpTransport(input)).not.toThrow()
      const transport = createHttpTransport(input)
      transport.log('INFO', 'hi')
      await transport.flush()
      expect(stub.calls[0]?.url).toBe('https://ingest.example/v1')
    } finally {
      stub.restore()
    }
  })
})

describe('a failed send', () => {
  const SECRET_URL = 'https://logs.example.test/ingest?api-key=PLAN197SECRET'

  /** Logs one entry and waits for the interval flush to report its failure. */
  const sendThatFails = async (
    rejection: unknown,
    reported: () => boolean,
    onError?: (error: unknown) => void
  ): Promise<void> => {
    const stub = stubFetch([{ reject: rejection }])
    try {
      const transport = createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'Test',
        options: { flushIntervalMs: 5, onError, retries: 0 },
        url: SECRET_URL
      })
      transport.log('INFO', 'hello')
      await waitFor(reported)
    } finally {
      stub.restore()
    }
  }

  test('a network failure under Bun reports the code without the endpoint URL', async () => {
    const onError = mock((_error: unknown) => {})
    await sendThatFails(
      Object.assign(new TypeError('Unable to connect'), {
        code: 'ECONNREFUSED',
        path: SECRET_URL
      }),
      () => onError.mock.calls.length > 0,
      onError
    )

    expect(onError).toHaveBeenCalledTimes(1)
    const error = onError.mock.calls[0]?.[0] as Error
    const inspected = inspect(error)
    expect(inspected).not.toContain('PLAN197SECRET')
    expect(inspected).not.toContain('logs.example.test')
    expect(error.message).toStartWith('[logixlysia] Test transport:')
    expect(error.message).toContain('ECONNREFUSED')
  })

  test('a network failure under Node reports the code from its cause', async () => {
    const onError = mock((_error: unknown) => {})
    await sendThatFails(
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('connect'), { code: 'ECONNRESET' })
      }),
      () => onError.mock.calls.length > 0,
      onError
    )

    expect(onError).toHaveBeenCalledTimes(1)
    const error = onError.mock.calls[0]?.[0] as Error
    expect(error.message).toContain('ECONNRESET')
  })

  test('without onError, stderr never shows the endpoint URL', async () => {
    const console = spyConsole(['error'])
    try {
      await sendThatFails(
        Object.assign(new TypeError('Unable to connect'), {
          code: 'ECONNREFUSED',
          path: SECRET_URL
        }),
        () => console.spies.error.mock.calls.length > 0
      )

      expect(console.spies.error).toHaveBeenCalled()
      for (const call of console.spies.error.mock.calls) {
        for (const argument of call) {
          expect(inspect(argument)).not.toContain('PLAN197SECRET')
        }
      }
    } finally {
      console.restore()
    }
  })
})

const eight = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
const atMostTwo = (messages: string[]) => (messages.length > 2 ? 413 : 200)

describe('a 413 response', () => {
  interface Dropped {
    count: number
    reason: 'closed' | 'queue-full' | 'rejected' | 'send-failed'
  }

  interface Request {
    messages: string[]
    status: number
  }

  /**
   * Answers each request with `statusFor` its messages, logs `messages`,
   * flushes, and returns every request in the order it was made. A request
   * answered with success reports `rejectedFor` its messages as not stored.
   */
  const sendAnsweredBy = async (
    messages: string[],
    statusFor: (messages: string[]) => number,
    rejectedFor: (messages: string[]) => number = () => 0
  ) => {
    const requests: Request[] = []
    const onDropped = mock((_info: Dropped) => {})
    const onError = mock((_error: unknown) => {})
    const original = globalThis.fetch
    globalThis.fetch = ((_url: string, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body)) as string[]
      const status = statusFor(sent)
      requests.push({ messages: sent, status })
      return Promise.resolve(
        Response.json({ rejected: rejectedFor(sent) }, { status })
      )
    }) as unknown as typeof fetch
    try {
      const transport = createHttpTransport({
        body: entries => JSON.stringify(entries.map(e => e.message)),
        headers: {},
        name: 'Test',
        options: {
          flushIntervalMs: 60_000,
          maxBatchSize: 100,
          onDropped,
          onError,
          retries: 0
        },
        rejected: answer => {
          const count = (answer as { rejected?: number }).rejected
          return count ? { count } : undefined
        },
        url: 'https://ingest.example/v1'
      })
      for (const message of messages) {
        transport.log('INFO', message)
      }
      let flushed: Error | undefined
      try {
        await transport.flush()
      } catch (error) {
        flushed = error as Error
      }
      return { flushed, onDropped, onError, requests }
    } finally {
      globalThis.fetch = original
    }
  }

  const delivered = (requests: Request[]): string[] =>
    requests.filter(r => r.status === 200).flatMap(r => r.messages)

  test('splits the batch until every record is delivered', async () => {
    const { flushed, onDropped, requests } = await sendAnsweredBy(
      eight,
      atMostTwo
    )

    expect(flushed).toBeUndefined()
    expect(delivered(requests).toSorted()).toEqual(eight)
    expect(onDropped).not.toHaveBeenCalled()
  })

  test('delivers the halves in the order they were logged', async () => {
    const { requests } = await sendAnsweredBy(eight, atMostTwo)

    expect(delivered(requests)).toEqual(eight)
  })

  test('rejects only a record too large by itself', async () => {
    const { flushed, onDropped, onError, requests } = await sendAnsweredBy(
      ['a', 'big', 'b', 'c'],
      messages => (messages.includes('big') ? 413 : 200)
    )

    expect(flushed).toBeUndefined()
    expect(delivered(requests)).toEqual(['a', 'b', 'c'])
    expect(onDropped.mock.calls).toEqual([[{ count: 1, reason: 'rejected' }]])
    expect(onError).toHaveBeenCalledTimes(1)
    const [error] = onError.mock.calls[0] ?? []
    expect((error as Error).message).toContain('413')
  })

  test('counts what each half rejected, bounded by that half', async () => {
    const { flushed, onDropped } = await sendAnsweredBy(
      ['a', 'b', 'c', 'd'],
      atMostTwo,
      messages => {
        if (messages.includes('a')) {
          return 50
        }
        return messages.includes('c') ? 1 : 0
      }
    )

    expect(flushed).toBeUndefined()
    expect(onDropped.mock.calls).toEqual([[{ count: 3, reason: 'rejected' }]])
  })

  test('fails a lone record too large by itself, as before', async () => {
    const { flushed, onDropped, requests } = await sendAnsweredBy(
      ['big'],
      () => 413
    )

    expect(flushed?.message).toContain('HTTP 413')
    expect(requests).toHaveLength(1)
    expect(onDropped.mock.calls).toEqual([
      [{ count: 1, reason: 'send-failed' }]
    ])
  })

  test('fails the whole batch when a half fails for another reason', async () => {
    const { flushed, onDropped } = await sendAnsweredBy(
      ['a', 'b', 'c', 'd'],
      messages => {
        if (messages.length > 2) {
          return 413
        }
        return messages.includes('c') ? 400 : 200
      }
    )

    expect(flushed?.message).toContain('HTTP 400')
    expect(onDropped.mock.calls).toEqual([
      [{ count: 4, reason: 'send-failed' }]
    ])
  })
})

describe('an endpoint that answers with a redirect', () => {
  // Points back at the same server, so a followed redirect would be counted.
  const LOCATION = '/moved?api_key=from-location'

  test.each([301, 302, 307, 308])(
    'a %i fails the batch after one request and names the redirect',
    async status => {
      let requests = 0
      let forwarded = 0
      const server = Bun.serve({
        fetch(request) {
          if (new URL(request.url).pathname === '/moved') {
            forwarded += 1
            return new Response('')
          }
          requests += 1
          return new Response('moved', {
            headers: { Location: LOCATION },
            status
          })
        },
        port: 0
      })
      try {
        const transport = createHttpTransport({
          body: entries => JSON.stringify(entries),
          headers: { Authorization: 'Bearer token' },
          name: 'Test',
          options: { flushIntervalMs: 60_000, onError: () => {} },
          url: `http://127.0.0.1:${server.port}/ingest`
        })
        transport.log('INFO', 'hello')
        let flushed: Error | undefined
        try {
          await transport.flush()
        } catch (error) {
          flushed = error as Error
        }

        expect(requests).toBe(1)
        expect(forwarded).toBe(0)
        expect(flushed?.message).toBe(
          `[logixlysia] Test transport: HTTP ${status}, a redirect, which is not followed`
        )
        expect(flushed?.message).not.toContain('/moved')
        expect(flushed?.message).not.toContain('from-location')
      } finally {
        await server.stop(true)
      }
    }
  )
})

describe('postWithRetry', () => {
  test('retries a 408 response and succeeds', async () => {
    const stub = stubFetch([{ status: 408 }, { status: 200 }])
    try {
      await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 2,
        timeout: 1000,
        url: 'https://example.com/ingest'
      })
      expect(stub.calls).toHaveLength(2)
    } finally {
      stub.restore()
    }
  })

  test('retries 5xx responses and succeeds', async () => {
    const stub = stubFetch([{ status: 500 }, { status: 200 }])
    try {
      await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 2,
        timeout: 1000,
        url: 'https://example.com/ingest'
      })
      expect(stub.calls).toHaveLength(2)
    } finally {
      stub.restore()
    }
  })

  test('does not retry non-retryable 4xx responses', async () => {
    const stub = stubFetch([{ body: 'bad key', status: 401 }])
    try {
      await expect(
        postWithRetry({
          body: '{}',
          headers: {},
          name: 'Test',
          retries: 2,
          timeout: 1000,
          url: 'https://example.com/ingest'
        })
      ).rejects.toThrow('HTTP 401')
      expect(stub.calls).toHaveLength(1)
    } finally {
      stub.restore()
    }
  })

  test('leaves the response body out of the error by default', async () => {
    const echoed = 'scheme or token does not match: Bearer test-token-123'
    const stub = stubFetch([{ body: echoed, status: 401 }])
    try {
      const rejection = await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 0,
        timeout: 1000,
        url: 'https://example.com/ingest'
      }).catch((error: Error) => error)
      expect(rejection).toEqual(
        new Error('[logixlysia] Test transport: HTTP 401')
      )
    } finally {
      stub.restore()
    }
  })

  test.each([
    ['1', 'HTTP 401 — bad key'],
    ['true', 'HTTP 401'],
    ['', 'HTTP 401']
  ])(
    'with LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=%p the error ends in %p',
    async (value, ending) => {
      const stub = stubFetch([{ body: 'bad key', status: 401 }])
      process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS = value
      try {
        const rejection = await postWithRetry({
          body: '{}',
          headers: {},
          name: 'Test',
          retries: 0,
          timeout: 1000,
          url: 'https://example.com/ingest'
        }).catch((error: Error) => error)
        expect((rejection as Error).message).toBe(
          `[logixlysia] Test transport: ${ending}`
        )
      } finally {
        delete process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS
        stub.restore()
      }
    }
  )

  test('honors Retry-After on 429', async () => {
    const stub = stubFetch([
      { headers: { 'retry-after': '1' }, status: 429 },
      { status: 200 }
    ])
    const startedAt = performance.now()
    try {
      await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 2,
        timeout: 1000,
        url: 'https://example.com/ingest'
      })
      expect(performance.now() - startedAt).toBeGreaterThanOrEqual(900)
      expect(stub.calls).toHaveLength(2)
    } finally {
      stub.restore()
    }
  })

  test('wraps a non-Error rejection in a transport error', async () => {
    const stub = stubFetch([{ reject: 'boom' }])
    try {
      await expect(
        postWithRetry({
          body: '{}',
          headers: {},
          name: 'Test',
          retries: 0,
          timeout: 1000,
          url: 'https://example.com/ingest'
        })
      ).rejects.toThrow('[logixlysia] Test transport: request failed')
      expect(stub.calls).toHaveLength(1)
    } finally {
      stub.restore()
    }
  })

  test('retries after an aborted request', async () => {
    const stub = stubFetch([
      { reject: new DOMException('aborted', 'AbortError') },
      { status: 200 }
    ])
    try {
      await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 2,
        timeout: 1000,
        url: 'https://example.com/ingest'
      })
      expect(stub.calls).toHaveLength(2)
    } finally {
      stub.restore()
    }
  })

  test('throws the last error once retries are exhausted', async () => {
    const stub = stubFetch([{ status: 503 }])
    try {
      await expect(
        postWithRetry({
          body: '{}',
          headers: {},
          name: 'Test',
          retries: 1,
          timeout: 1000,
          url: 'https://example.com/ingest'
        })
      ).rejects.toThrow('HTTP 503')
      expect(stub.calls).toHaveLength(2)
    } finally {
      stub.restore()
    }
  })

  test('sanitizes escape sequences out of the response body preview', async () => {
    const stub = stubFetch([{ body: 'x\u001B[31my', status: 500 }])
    process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS = '1'
    try {
      const rejection = await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 0,
        timeout: 1000,
        url: 'https://example.com/ingest'
      }).catch((error: Error) => error)
      expect(rejection).toBeInstanceOf(Error)
      expect((rejection as Error).message).toContain('HTTP 500 — x')
      expect((rejection as Error).message).not.toContain('\u001B')
    } finally {
      delete process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS
      stub.restore()
    }
  })

  test('keeps the preview of an error body when the stream fails after 1 KB', async () => {
    const original = globalThis.fetch
    const body = '0123456789'.repeat(103).slice(0, 1024)
    let pulls = 0
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>(
            {
              pull(controller) {
                pulls += 1
                if (pulls === 1) {
                  controller.enqueue(new TextEncoder().encode(body))
                  return
                }
                controller.error(new Error('stalled'))
              }
            },
            { highWaterMark: 0 }
          ),
          { status: 400 }
        )
      )
    ) as unknown as typeof fetch
    process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS = '1'
    try {
      const rejection = await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 0,
        timeout: 2000,
        url: 'https://example.com/ingest'
      }).catch((error: Error) => error)
      expect(rejection).toBeInstanceOf(Error)
      expect((rejection as Error).message).toContain(
        `HTTP 400 — ${body.slice(0, 200)}`
      )
    } finally {
      delete process.env.LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS
      globalThis.fetch = original
    }
  })

  test('does not read again once an error body has delivered 1 KB', async () => {
    const original = globalThis.fetch
    let pulls = 0
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>(
            {
              pull(controller) {
                pulls += 1
                controller.enqueue(new Uint8Array(1024).fill(120))
              }
            },
            { highWaterMark: 0 }
          ),
          { status: 400 }
        )
      )
    ) as unknown as typeof fetch
    try {
      await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 0,
        timeout: 2000,
        url: 'https://example.com/ingest'
      }).catch(() => {})
      expect(pulls).toBe(1)
    } finally {
      globalThis.fetch = original
    }
  })

  test('reads at most 1 KB of an error body', async () => {
    const original = globalThis.fetch
    const chunk = new Uint8Array(64 * 1024).fill(120)
    let pulls = 0
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              pulls += 1
              controller.enqueue(chunk)
              if (pulls >= MAX_TEST_PULLS) {
                controller.close()
              }
            }
          }),
          { status: 400 }
        )
      )
    ) as unknown as typeof fetch
    try {
      const rejection = await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 0,
        timeout: 2000,
        url: 'https://example.com/ingest'
      }).catch((error: Error) => error)
      expect(rejection).toBeInstanceOf(Error)
      expect((rejection as Error).message).toContain('HTTP 400')
      expect(pulls).toBeLessThanOrEqual(2)
    } finally {
      globalThis.fetch = original
    }
  })

  test('cancels the error body stream when reading it throws', async () => {
    const original = globalThis.fetch
    let cancelled = false
    // A real errored stream never runs its source `cancel`, so the reader is faked.
    const failingResponse = {
      body: {
        getReader: () => ({
          cancel: () => {
            cancelled = true
            return Promise.resolve()
          },
          read: () => Promise.reject(new Error('read failed'))
        })
      },
      headers: new Headers(),
      ok: false,
      status: 400
    }
    globalThis.fetch = mock(() =>
      Promise.resolve(failingResponse)
    ) as unknown as typeof fetch
    try {
      const rejection = await postWithRetry({
        body: '{}',
        headers: {},
        name: 'Test',
        retries: 0,
        timeout: 2000,
        url: 'https://example.com/ingest'
      }).catch((error: Error) => error)
      expect(rejection).toBeInstanceOf(Error)
      expect((rejection as Error).message).toContain('HTTP 400')
      expect(cancelled).toBe(true)
    } finally {
      globalThis.fetch = original
    }
  })

  test.concurrent(
    'a process whose only pending work is a retry backoff exits promptly',
    async () => {
      const script = `
      import { postWithRetry } from './src/adapters/shared'
      globalThis.fetch = () =>
        Promise.resolve(
          new Response('', { status: 429, headers: { 'retry-after': '30' } })
        )
      postWithRetry({
        body: '{}',
        headers: {},
        name: 'test',
        retries: 2,
        timeout: 1000,
        url: 'https://example.invalid/v1'
      }).catch(() => {})
    `
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'an awaited flush survives a retry backoff when nothing else keeps the process alive',
    async () => {
      const script = `
      import { createHttpTransport } from './src/adapters/shared'
      let count = 0
      const server = Bun.serve({
        port: 0,
        fetch() {
          count += 1
          return new Response('', { status: count === 1 ? 503 : 200 })
        }
      })
      server.unref()
      const transport = createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'test',
        options: { flushIntervalMs: 60_000, retries: 1 },
        url: 'http://127.0.0.1:' + server.port + '/ingest'
      })
      transport.log('INFO', 'hello', {})
      transport.flush().then(() => {
        console.log('sent:' + count)
        server.stop(true)
      })
    `
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      // The count is a lower bound: under load a keep-alive retry can reach the server twice.
      expect(proc.stdout).toMatch(/^sent:[2-9]\n/u)
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )
})

/** A script that logs one entry to a local sink and then has nothing left to do. */
const exitScript = (input: {
  end?: string
  fetch?: string
  flushIntervalMs?: number
  options?: string
}): string => `
    import { createHttpTransport } from './src/adapters/shared'
    let count = 0
    const server = Bun.serve({
      port: 0,
      fetch: ${input.fetch ?? "() => { count += 1; return new Response('') }"}
    })
    server.unref()
    const transport = createHttpTransport({
      body: entries => JSON.stringify(entries),
      headers: {},
      name: 'test',
      options: { flushIntervalMs: ${input.flushIntervalMs ?? 60_000}, ${input.options ?? ''} },
      url: 'http://127.0.0.1:' + server.port + '/ingest'
    })
    transport.log('INFO', 'hello', {})
    ${input.end ?? ''}
  `

describe('a process that ends on its own', () => {
  test.concurrent(
    'a script that ends with entries buffered sends them before it exits',
    async () => {
      const script = exitScript({
        end: "process.on('exit', () => console.log('sent:' + count))"
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.stdout).toBe('sent:1\n')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'the exit flush gives up within five seconds when the backend does not answer',
    async () => {
      const script = exitScript({
        fetch: '() => new Promise(() => {})',
        options: `timeout: 60_000,
        onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toContain('dropped:1:send-failed')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeGreaterThanOrEqual(4500)
      expect(proc.elapsedMs).toBeLessThan(15_000)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a line that a later beforeExit listener logs is still sent',
    async () => {
      const script = exitScript({
        end: `let ran = false
      process.on('beforeExit', async () => {
        if (ran) return
        ran = true
        transport.log('INFO', 'done', {})
        await transport.flush()
      })
      process.on('exit', () => console.log('sent:' + count))`,
        fetch: `async request => {
        count += (await request.json()).length
        return new Response('')
      }`,
        options: `onDropped: dropped => console.log('dropped:' + dropped.reason)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.stdout).toBe('sent:2\n')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a line that a beforeExit listener logs without flushing is still sent',
    async () => {
      const script = exitScript({
        end: `let ran = false
      process.on('beforeExit', () => {
        if (ran) return
        ran = true
        transport.log('INFO', 'done', {})
      })
      process.on('exit', () => console.log('sent:' + count))`,
        fetch: `async request => {
        count += (await request.json()).length
        return new Response('')
      }`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.stdout).toBe('sent:2\n')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a beforeExit listener that logs every time still lets the process exit',
    async () => {
      const script = exitScript({
        end: `process.on('beforeExit', () => transport.log('INFO', 'exiting', {}))
      process.on('exit', () => console.log('sent:' + count))`,
        fetch: `async request => {
        count += (await request.json()).length
        return new Response('')
      }`,
        options: `onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toMatch(/^dropped:[1-9]:send-failed\nsent:[1-9]\n$/u)
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'an onDropped that logs to the same adapter still lets the process exit',
    async () => {
      const script = exitScript({
        end: "process.on('exit', () => console.log('sent:' + count))",
        fetch: `() => {
        count += 1
        return new Response('', { status: 400 })
      }`,
        options: `retries: 0,
        onDropped: () => transport.log('WARNING', 'lost', {}),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      // Three rounds as a rule; under load a socket slow to close can start
      // the budget over, and the exit window still bounds it.
      expect(proc.stdout).toMatch(/^sent:[3-9]\n$/u)
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'with a backend that does not answer, a listener that logs every time waits five seconds in all',
    async () => {
      const script = exitScript({
        end: "process.on('beforeExit', () => transport.log('INFO', 'exiting', {}))",
        fetch: '() => new Promise(() => {})',
        options: `timeout: 60_000,
        onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe('dropped:1:send-failed\ndropped:2:send-failed\n')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeGreaterThanOrEqual(4500)
      expect(proc.elapsedMs).toBeLessThan(15_000)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a job loop that a beforeExit listener runs gets every line sent',
    async () => {
      const script = exitScript({
        end: `let jobs = 0
      process.on('beforeExit', () => {
        if (jobs === 8) return
        jobs += 1
        transport.log('INFO', 'job ' + jobs, {})
        setTimeout(() => {}, 300)
      })
      process.on('exit', () => console.log('sent:' + count))`,
        fetch: `async request => {
        count += (await request.json()).length
        return new Response('')
      }`,
        flushIntervalMs: 500,
        options: `onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.stdout).toBe('sent:9\n')
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a job loop of short jobs that a beforeExit listener runs gets every line sent',
    async () => {
      const script = exitScript({
        end: `let jobs = 0
      process.on('beforeExit', () => {
        if (jobs === 20) return
        jobs += 1
        transport.log('INFO', 'job ' + jobs, {})
        setTimeout(() => {}, 10)
      })
      process.on('exit', () => console.log('sent:' + count))`,
        fetch: `async request => {
        count += (await request.json()).length
        return new Response('')
      }`,
        flushIntervalMs: 2000,
        options: `onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.stdout).toBe('sent:21\n')
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'what a deadline round left buffered goes out on the timer while the process keeps running',
    async () => {
      const script = exitScript({
        end: `transport.log('INFO', 'second', {})
      let fired = false
      process.on('beforeExit', () => {
        if (fired) return
        fired = true
        setTimeout(() => process.exit(0), 6500)
      })
      process.on('exit', () => console.log('sent:' + count))`,
        fetch: `async request => {
        const entries = await request.json()
        if (count === 0 && entries[0].message === 'hello') {
          return new Promise(() => {})
        }
        count += entries.length
        return new Response('')
      }`,
        flushIntervalMs: 500,
        options: `maxEntriesPerRequest: 1,
        timeout: 60_000,
        onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe('dropped:1:send-failed\nsent:1\n')
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a process that keeps running after a beforeExit sends what it logs later',
    async () => {
      const script = exitScript({
        end: `let fired = false
      process.on('beforeExit', () => {
        if (fired) return
        fired = true
        let ticks = 0
        const interval = setInterval(() => {
          transport.log('INFO', 'tick ' + ticks, {})
          ticks += 1
          if (ticks === 6) clearInterval(interval)
        }, 1000)
      })
      process.on('exit', () => console.log('sent:' + count))`,
        fetch: `async request => {
        count += (await request.json()).length
        return new Response('')
      }`,
        flushIntervalMs: 60_000,
        options: `onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.stdout).toBe('sent:7\n')
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'the failure of a send before exit reaches onError',
    async () => {
      const script = exitScript({
        fetch: "() => new Response('', { status: 400 })",
        options: `onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: error => console.log('error:' + error.message)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe(
        'dropped:1:send-failed\nerror:[logixlysia] test transport: HTTP 400\n'
      )
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'what the exit flush gives up on reaches onError once',
    async () => {
      const script = exitScript({
        end: 'globalThis.fetch = () => new Promise(() => {})',
        options: `timeout: 60_000,
        onError: error => {
          console.log('error:' + error.message)
          process.exit(0)
        }`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe(
        'error:[logixlysia] test transport: gave up on 1 entry in flight when the process was about to exit\n'
      )
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent.each([
    [
      'the exit rounds are used up',
      `if (fires < 4) transport.log('INFO', 'round ' + fires, {})
        else if (fires === 4) setTimeout(() => process.exit(0), 1500)`,
      4
    ],
    [
      'the exit window has passed',
      `if (fires === 1) {
          ahead = 11_000
          setTimeout(() => {}, 50)
        } else if (fires === 2) {
          transport.log('INFO', 'late', {})
          setTimeout(() => {}, 1)
        } else if (fires === 3) setTimeout(() => process.exit(0), 1500)`,
      2
    ]
  ])(
    'a process that keeps running once %s sends on its own again',
    async (_name, onFire, logged) => {
      const script = exitScript({
        end: `globalThis.fetch = async (_url, init) => {
        // A request keeps the event loop busy until its answer is there.
        await new Promise(resolve => setTimeout(resolve, 1))
        count += JSON.parse(init.body).length
        return new Response('')
      }
      const { now } = performance
      let ahead = 0
      performance.now = () => now.call(performance) + ahead
      let fires = 0
      process.on('beforeExit', () => {
        fires += 1
        ${onFire}
      })
      process.on('exit', () => console.log('sent:' + count))`,
        flushIntervalMs: 200,
        options: `onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.stdout).toBe(`sent:${logged}\n`)
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent.each([
    [
      'closes after the deadline',
      `new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            setTimeout(() => reject(init.signal.reason), 20)
          })
        })`
    ],
    [
      'waits for its next try at the deadline',
      `Promise.resolve(
          new Response('', { headers: { 'retry-after': '30' }, status: 503 })
        )`
    ]
  ])(
    'a process that keeps running sends on its own again when the request it gave up %s',
    async (_name, first) => {
      const script = exitScript({
        end: `let requests = 0
      globalThis.fetch = (_url, init) => {
        requests += 1
        if (requests === 1) return ${first}
        count += JSON.parse(init.body).length
        return Promise.resolve(new Response(''))
      }
      let fired = false
      process.on('beforeExit', () => {
        if (fired) return
        fired = true
        setTimeout(() => transport.log('INFO', 'later', {}), 5500)
        setTimeout(() => process.exit(0), 7000)
      })
      process.on('exit', () => console.log('sent:' + count))`,
        flushIntervalMs: 200,
        options: `timeout: 60_000,
        onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe('dropped:1:send-failed\nsent:1\n')
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a line logged after the queue emptied and no beforeExit follows is reported at exit',
    async () => {
      const script = exitScript({
        end: `await transport.flush()
      process.on('beforeExit', () => {
        transport.log('INFO', 'bye', {})
        // Under load Bun can fire beforeExit again, which would send the line.
        process.exit()
      })
      process.on('exit', () => console.log('sent:' + count))`,
        options: `onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: error => console.log('error:' + error.message)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe(
        'dropped:1:send-failed\nerror:[logixlysia] test transport: could not send 1 entry before the process exited\nsent:1\n'
      )
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a log from an onDropped while the exit gives up starts no request that outlives it',
    async () => {
      const script = exitScript({
        fetch: '() => new Promise(() => {})',
        options: `maxBatchSize: 2,
        retries: 0,
        timeout: 60_000,
        onDropped: dropped => {
          console.log('dropped:' + dropped.count + ':' + dropped.reason)
          if (dropped.count === 1) {
            transport.log('WARNING', 'lost 1', {})
            transport.log('WARNING', 'lost 2', {})
          }
        },
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe('dropped:1:send-failed\ndropped:2:send-failed\n')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(15_000)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a timer drain waiting when an exit round runs out starts no request after it',
    async () => {
      const script = exitScript({
        end: `let ran = false
      process.on('beforeExit', () => {
        if (ran) return
        ran = true
        transport.log('INFO', 'done', {})
      })
      process.on('exit', () => console.log('requests:' + count))`,
        fetch: '() => { count += 1; return new Promise(() => {}) }',
        flushIntervalMs: 100,
        options: `retries: 0,
        timeout: 8000,
        onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toContain('requests:1\n')
      expect(proc.stdout).not.toContain('requests:2')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeGreaterThanOrEqual(4500)
      expect(proc.elapsedMs).toBeLessThan(12_000)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a log that filled a batch during an exit round starts no request after it',
    async () => {
      const script = exitScript({
        end: `let ran = false
      process.on('beforeExit', () => {
        if (ran) return
        ran = true
        for (const message of ['a', 'b', 'c']) {
          transport.log('INFO', message, {})?.catch(() => {})
        }
      })
      process.on('exit', () => console.log('requests:' + count))`,
        fetch: '() => { count += 1; return new Promise(() => {}) }',
        options: `maxBatchSize: 3,
        maxEntriesPerRequest: 1,
        maxConcurrentRequests: 2,
        retries: 0,
        timeout: 8000,
        onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      // The round's request and the one the full batch started before the
      // deadline, both given up at it.
      expect(proc.stdout).toContain('requests:2\n')
      expect(proc.stdout).not.toMatch(/requests:[34]/u)
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeGreaterThanOrEqual(4500)
      expect(proc.elapsedMs).toBeLessThan(12_000)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a full batch waiting when an exit round gives up a slow-closing request is not sent after it',
    async () => {
      const script = exitScript({
        end: `globalThis.fetch = (_url, init) => {
        count += 1
        return new Promise((_resolve, reject) => {
          // Holds the process open as a socket would, and closes 20 ms
          // after the abort, past the moment the exit budget starts over.
          const open = setTimeout(() => {}, 60_000)
          init.signal.addEventListener('abort', () => {
            setTimeout(() => {
              clearTimeout(open)
              reject(init.signal.reason)
            }, 20)
          }, { once: true })
        })
      }
      let ran = false
      process.on('beforeExit', () => {
        if (ran) return
        ran = true
        for (const message of ['a', 'b']) {
          transport.log('INFO', message, {})?.catch(() => {})
        }
      })
      process.on('exit', () => console.log('requests:' + count))`,
        options: `maxBatchSize: 2,
        retries: 0,
        timeout: 12_000,
        onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe(
        'dropped:1:send-failed\ndropped:2:send-failed\nrequests:1\n'
      )
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(12_000)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'entries beyond the waiting bound are dropped once the exit budget is spent',
    async () => {
      const script = exitScript({
        end: `let fires = 0
      process.on('beforeExit', () => {
        fires += 1
        if (fires < 4) {
          transport.log('INFO', 'round ' + fires, {})
        } else if (fires === 4) {
          for (const message of ['a', 'b', 'c']) transport.log('INFO', message, {})
        }
      })
      process.on('exit', () => console.log('sent:' + count))`,
        fetch: `async request => {
        count += (await request.json()).length
        return new Response('')
      }`,
        options: `maxBatchSize: 2,
        maxPendingBatches: 1,
        onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      // How many rounds send depends on load, as above; that every entry is
      // sent or reported does not.
      expect(proc.stdout).toMatch(
        /^(?:dropped:\d+:(?:queue-full|send-failed)\n)+sent:\d+\n$/u
      )
      const drops = Array.from(
        proc.stdout.matchAll(/^dropped:(?<count>\d+):(?<reason>\S+)$/gmu),
        match => match.groups ?? {}
      )
      const lost = drops.reduce((total, { count }) => total + Number(count), 0)
      const sent = Number(
        /^sent:(?<count>\d+)$/mu.exec(proc.stdout)?.groups?.count
      )
      expect(sent + lost).toBe(7)
      expect(drops.map(({ reason }) => reason)).toContain('queue-full')
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a line an onDropped logs while the exit report runs is reported too',
    async () => {
      const script = exitScript({
        end: 'process.exit(0)',
        options: `onDropped: dropped => {
          console.log('dropped:' + dropped.count + ':' + dropped.reason)
          transport.log('WARNING', 'lost', {})
        },
        onError: error => console.log('error:' + error.message)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe(
        'dropped:1:send-failed\nerror:[logixlysia] test transport: could not send 1 entry before the process exited\ndropped:1:send-failed\nerror:[logixlysia] test transport: could not send 1 entry before the process exited\n'
      )
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a line logged at exit to an adapter that already reported is reported too',
    async () => {
      const script = exitScript({
        end: `const other = createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'other',
        options: {
          flushIntervalMs: 60_000,
          onDropped: dropped => {
            console.log('other:' + dropped.count + ':' + dropped.reason)
            transport.log('WARNING', 'lost by other', {})
          },
          onError: error => console.log('error:' + error.message)
        },
        url: 'http://127.0.0.1:' + server.port + '/ingest'
      })
      other.log('INFO', 'hello', {})
      process.exit(0)`,
        options: `onDropped: dropped => console.log('test:' + dropped.count + ':' + dropped.reason),
        onError: error => console.log('error:' + error.message)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe(
        [
          'test:1:send-failed',
          'error:[logixlysia] test transport: could not send 1 entry before the process exited',
          'other:1:send-failed',
          'error:[logixlysia] other transport: could not send 1 entry before the process exited',
          'test:1:send-failed',
          'error:[logixlysia] test transport: could not send 1 entry before the process exited',
          ''
        ].join('\n')
      )
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  for (const order of ['ab', 'ba']) {
    test.concurrent(
      `what a hook logs while late lines are reported is not reported, queues ${order}`,
      async () => {
        const script = exitScript({
          end: `const drops = { a: [], b: [] }
      const queues = {}
      for (const name of '${order}') {
        queues[name] = createHttpTransport({
          body: entries => JSON.stringify(entries),
          headers: {},
          name,
          options: {
            flushIntervalMs: 60_000,
            onDropped: dropped => {
              drops[name].push(dropped.count)
              if (drops[name].length === 1) queues[name].log('INFO', 'again', {})
              if (name === 'a' && drops.a.length === 2) queues.b.log('INFO', 'from a', {})
            },
            onError: () => {}
          },
          url: 'http://127.0.0.1:' + server.port + '/ingest'
        })
      }
      for (const name of '${order}') queues[name].log('INFO', 'hello', {})
      process.on('exit', () => console.log(JSON.stringify(drops)))
      process.exit(0)`,
          options: 'onError: () => {}'
        })
        const proc = await runScript(script, { cwd: packageRoot })

        expect(proc.stdout).toBe('{"a":[1,1],"b":[1,1]}\n')
        expect(proc.exitCode).toBe(0)
        expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
      },
      CHILD_PROCESS_TIMEOUT_MS
    )
  }

  test.concurrent(
    'after a round a backend did not answer in time, no round starts again',
    async () => {
      const script = exitScript({
        end: `let fires = 0
      process.on('beforeExit', () => {
        fires += 1
        transport.log('INFO', 'exiting', {})
        if (fires <= 3) setTimeout(() => {}, 20)
      })
      process.on('exit', () => console.log('requests:' + count))`,
        fetch: `() => {
        count += 1
        return new Promise(() => {})
      }`,
        options: 'timeout: 60_000, onError: () => {}'
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe('requests:1\n')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(EXIT_SEND_MS + MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a script that flushed gets no send ten seconds after its event loop first emptied',
    async () => {
      const script = exitScript({
        end: `await transport.flush()
      let fires = 0
      process.on('beforeExit', () => {
        fires += 1
        if (fires === 1) {
          setTimeout(() => transport.log('INFO', 'late', {}), 10_500)
        }
      })
      process.on('exit', () => console.log('requests:' + count))`,
        options: `onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stdout).toBe('dropped:1:send-failed\nrequests:1\n')
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'no round starts ten seconds after the event loop first emptied',
    async () => {
      const script = exitScript({
        end: `let fires = 0
      process.on('beforeExit', () => {
        fires += 1
        if (fires === 1) {
          setTimeout(() => transport.log('INFO', 'late', {}), 10_500)
        }
      })
      process.on('exit', () => console.log('requests:' + count))`,
        options: `onDropped: dropped => console.log('dropped:' + dropped.count + ':' + dropped.reason),
        onError: () => {}`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      // The first round sends 'hello'; 'late' comes after the window closed.
      expect(proc.stdout).toBe('dropped:1:send-failed\nrequests:1\n')
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a batch waiting to retry when the script ends is still sent',
    async () => {
      const script = exitScript({
        end: `await new Promise(resolve => setTimeout(resolve, 200))
      process.on('exit', () => console.log('sent:' + count))`,
        fetch: `() => {
        count += 1
        return new Response('', { status: count === 1 ? 503 : 200 })
      }`,
        flushIntervalMs: 50,
        options: `retries: 2,
        onDropped: dropped => console.log('dropped:' + dropped.reason)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.stdout).toBe('sent:2\n')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    'a script that flushed exits without waiting',
    async () => {
      const script = exitScript({
        end: `process.on('exit', () => console.log('exit'))
      await transport.flush()
      console.log('sent:' + count)`
      })
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toBe('')
      expect(proc.stdout).toBe('sent:1\nexit\n')
      expect(proc.exitCode).toBe(0)
      expect(proc.elapsedMs).toBeLessThan(MAX_EXIT_MS)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )
})

const retryAfterResponse = (retryAfter: string): Response =>
  new Response(null, {
    headers: { 'retry-after': retryAfter },
    status: 429
  })

describe('resolveRetryDelay', () => {
  test('caps a long Retry-After at 30 seconds', () => {
    expect(resolveRetryDelay(retryAfterResponse('3600'), 0)).toBe(30_000)
  })

  test('accepts an HTTP-date Retry-After', () => {
    // An HTTP-date only carries whole seconds, so the delay lands just under.
    const fiveSecondsAhead = new Date(Date.now() + 5000).toUTCString()
    const delay = resolveRetryDelay(retryAfterResponse(fiveSecondsAhead), 0)
    expect(delay).toBeGreaterThan(3900)
    expect(delay).toBeLessThanOrEqual(5000)
  })

  test('falls back to jittered linear backoff for an unparsable value', () => {
    const delay = resolveRetryDelay(retryAfterResponse('abc'), 0)
    expect(delay).toBeGreaterThanOrEqual(125)
    expect(delay).toBeLessThanOrEqual(375)
  })

  test('falls back to jittered linear backoff without a response', () => {
    const delay = resolveRetryDelay(undefined, 1)
    expect(delay).toBeGreaterThanOrEqual(250)
    expect(delay).toBeLessThanOrEqual(750)
  })

  test.each([
    ['5', 5000],
    [' 5 ', 5000],
    ['0', 0]
  ])('reads the delta-seconds Retry-After %j as %p ms', (retryAfter, ms) => {
    expect(resolveRetryDelay(retryAfterResponse(retryAfter), 0)).toBe(ms)
  })

  // `1e3` and `0x10` are not `delta-seconds`, and `Date.parse` reads `+5` and
  // `5.5` as dates in 2001. Reading any of them as a delay would replace the
  // backoff with a wait the server never asked for, or with none at all.
  test.each(['1e3', '0x10', '+5', '5.5'])(
    'ignores the non-conforming Retry-After %j and backs off instead',
    retryAfter => {
      const delay = resolveRetryDelay(retryAfterResponse(retryAfter), 0)
      expect(delay).toBeGreaterThanOrEqual(125)
      expect(delay).toBeLessThanOrEqual(375)
    }
  )

  test('ignores an HTTP-date Retry-After that already passed', () => {
    const anHourAgo = new Date(Date.now() - 3_600_000).toUTCString()
    const delay = resolveRetryDelay(retryAfterResponse(anHourAgo), 0)
    expect(delay).toBeGreaterThanOrEqual(125)
    expect(delay).toBeLessThanOrEqual(375)
  })
})

describe('createBatchQueue', () => {
  test('a close that already gave up stops a send that had not reached the backend', async () => {
    const batches: LogEntry[][] = []
    const onDropped = mock((_info: { count: number; reason: string }) => {})
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      name: 'Test',
      onDropped,
      send: entries => {
        batches.push(entries)
        return Promise.resolve()
      }
    })

    queue.push(entry())?.catch(() => {})
    const closing = expect(
      queue.close({ signal: AbortSignal.abort() })
    ).rejects.toThrow('close gave up on 1 entries')
    await settle()

    await closing
    expect(onDropped.mock.calls).toEqual([[{ count: 1, reason: 'closed' }]])
    expect(batches).toHaveLength(0)
  })

  test('flushes immediately when maxBatchSize is reached', async () => {
    const batches: LogEntry[][] = []
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 2,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        return Promise.resolve()
      }
    })

    expect(queue.push(entry())).toBeUndefined()
    await queue.push(entry())
    expect(batches).toHaveLength(1)
    expect(batches[0]).toHaveLength(2)
  })

  test('flush() sends buffered entries and is a no-op when empty', async () => {
    const batches: LogEntry[][] = []
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 10,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        return Promise.resolve()
      }
    })

    queue.push(entry())
    await queue.flush()
    await queue.flush()
    expect(batches).toHaveLength(1)
    expect(batches[0]).toHaveLength(1)
  })

  test('flushes on the interval timer', async () => {
    const batches: LogEntry[][] = []
    const sent = deferred()
    const queue = createBatchQueue({
      flushIntervalMs: 5,
      maxBatchSize: 10,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        sent.resolve()
        return Promise.resolve()
      }
    })

    queue.push(entry())
    await sent.promise
    expect(batches).toHaveLength(1)
  })

  test('delivers batches in order when a send is slow', async () => {
    const batches: LogEntry[][] = []
    const slow = deferred()
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 2,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        return batches.length === 1 ? slow.promise : Promise.resolve()
      }
    })

    for (const message of ['a', 'b', 'c', 'd']) {
      queue.push(entry({ message }))
    }

    await Promise.resolve()
    expect(batches).toHaveLength(1)

    slow.resolve()
    await queue.flush()

    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ])
  })

  test('sends entries that arrive during a slow send together in the next request', async () => {
    const batches: LogEntry[][] = []
    const slow = deferred()
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 2,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        return batches.length === 1 ? slow.promise : Promise.resolve()
      }
    })

    for (const message of ['a', 'b', 'c', 'd', 'e', 'f']) {
      queue.push(entry({ message }))
    }

    await Promise.resolve()
    expect(batches).toHaveLength(1)

    slow.resolve()
    await queue.flush()

    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a', 'b'],
      ['c', 'd', 'e', 'f']
    ])
  })

  test('caps a coalesced request at maxEntriesPerRequest and keeps order', async () => {
    const batches: LogEntry[][] = []
    const slow = deferred()
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 2,
      maxEntriesPerRequest: 3,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        return batches.length === 1 ? slow.promise : Promise.resolve()
      }
    })

    for (const message of ['a', 'b', 'c', 'd', 'e', 'f']) {
      queue.push(entry({ message }))
    }

    await Promise.resolve()
    expect(batches).toHaveLength(1)

    slow.resolve()
    await queue.flush()

    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a', 'b'],
      ['c', 'd', 'e'],
      ['f']
    ])
  })

  test('starts the next request on its own only for a full batch', async () => {
    const batches: LogEntry[][] = []
    const sends: Deferred[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 2,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        const next = deferred()
        sends.push(next)
        return next.promise
      }
    })

    queue.push(entry({ message: 'a' }))
    const first = queue.push(entry({ message: 'b' }))
    queue.push(entry({ message: 'c' }))
    await Promise.resolve()
    sends[0]?.resolve()
    await first

    expect(batches).toHaveLength(1)

    const second = queue.flush()
    await Promise.resolve()
    queue.push(entry({ message: 'd' }))
    queue.push(entry({ message: 'e' }))
    sends[1]?.resolve()
    await second

    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a', 'b'],
      ['c'],
      ['d', 'e']
    ])

    sends[2]?.resolve()
    await queue.flush()
  })

  test('an entry left over after a capped request goes out on the timer', async () => {
    const batches: LogEntry[][] = []
    const slow = deferred()
    const queue = createBatchQueue({
      flushIntervalMs: 5,
      maxBatchSize: 2,
      maxEntriesPerRequest: 2,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        return batches.length === 1 ? slow.promise : Promise.resolve()
      }
    })

    for (const message of ['a', 'b', 'c', 'd']) {
      queue.push(entry({ message }))
    }
    const flushing = queue.flush()
    queue.push(entry({ message: 'e' }))
    slow.resolve()
    await flushing

    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ])

    await settle()

    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e']
    ])
  })

  test('flush() waits for a send that was already in flight', async () => {
    const slow = deferred()
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      name: 'Test',
      send: () => slow.promise
    })

    queue.push(entry())
    let flushed = false
    const flushing = (async () => {
      await queue.flush()
      flushed = true
    })()

    await Promise.resolve()
    expect(flushed).toBe(false)

    slow.resolve()
    await flushing
    expect(flushed).toBe(true)
  })

  test('flush() resolves once the entries pushed before it have settled, even while more arrive', async () => {
    const batches: LogEntry[][] = []
    const sends: Deferred[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        const next = deferred()
        sends.push(next)
        return next.promise
      }
    })

    queue.push(entry({ message: 'a' }))
    await Promise.resolve()
    let flushed = false
    const flushing = (async () => {
      await queue.flush()
      flushed = true
    })()
    queue.push(entry({ message: 'b' }))
    sends[0]?.resolve()
    await settle()

    expect(flushed).toBe(true)
    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a'],
      ['b']
    ])
    expect(sends).toHaveLength(2)

    sends[1]?.resolve()
    await flushing
    await queue.flush()
  })

  test('drops entries beyond the waiting bound and reports once per send', async () => {
    const batches: LogEntry[][] = []
    const stuck = deferred()
    const onError = mock((_error: unknown) => {})
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      maxPendingBatches: 2,
      name: 'Test',
      onError,
      send: entries => {
        batches.push(entries)
        return stuck.promise
      }
    })

    for (const message of ['a', 'b', 'c', 'd', 'e']) {
      queue.push(entry({ message }))
    }

    expect(onError).not.toHaveBeenCalled()

    stuck.resolve()
    await queue.flush()

    expect(onError).toHaveBeenCalledTimes(1)
    const [reported] = onError.mock.calls[0] ?? []
    expect(String(reported)).toContain('2 entries dropped')
    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a'],
      ['b', 'c']
    ])
  })

  test('reports entries dropped while onError handles an earlier drop', async () => {
    const reports: string[] = []
    const slow = deferred()
    let sends = 0
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      maxEntriesPerRequest: 1,
      maxPendingBatches: 2,
      name: 'Test',
      onError: error => {
        reports.push(String(error))
        if (reports.length === 1) {
          for (const message of ['x', 'y', 'z']) {
            queue.push(entry({ message }))
          }
        }
      },
      send: () => {
        sends += 1
        return sends === 1 ? slow.promise : Promise.resolve()
      }
    })

    for (const message of ['a', 'b', 'c', 'd', 'e']) {
      queue.push(entry({ message }))
    }
    slow.resolve()
    await queue.flush()
    await queue.flush()

    expect(reports).toEqual([
      'Error: [logixlysia] Test transport: 2 entries dropped while 2 were already waiting',
      'Error: [logixlysia] Test transport: 2 entries dropped while 2 were already waiting'
    ])
  })

  test('an onError that logs a drop through the queue never overlaps requests', async () => {
    let active = 0
    let maxActive = 0
    const sent: string[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      maxPendingBatches: 1,
      name: 'Test',
      onError: () => {
        queue.push(entry({ message: 'drop reported' }))
      },
      send: async entries => {
        active += 1
        maxActive = Math.max(maxActive, active)
        sent.push(...entries.map(item => item.message))
        await Promise.resolve()
        active -= 1
      }
    })

    for (const message of ['a', 'b', 'c', 'd']) {
      queue.push(entry({ message }))
    }
    await queue.flush()
    await queue.flush()

    expect(maxActive).toBe(1)
    expect(sent).toEqual(['a', 'b', 'drop reported'])
  })

  test('timer flush failure calls onError', async () => {
    const onError = mock((_error: unknown) => {})
    const console = spyConsole(['error'])
    const queue = createBatchQueue({
      flushIntervalMs: 5,
      maxBatchSize: 10,
      name: 'Test',
      onError,
      send: () => Promise.reject(new Error('boom'))
    })

    try {
      queue.push(entry())
      await settle()

      expect(onError).toHaveBeenCalledTimes(1)
      expect(console.spies.error).not.toHaveBeenCalled()
    } finally {
      console.restore()
    }
  })

  test('timer flush failure without onError logs to stderr once', async () => {
    const console = spyConsole(['error'])
    const queue = createBatchQueue({
      flushIntervalMs: 5,
      maxBatchSize: 10,
      name: 'Test',
      send: () => Promise.reject(new Error('boom'))
    })

    try {
      queue.push(entry())
      await settle()
      queue.push(entry())
      await settle()

      expect(console.spies.error).toHaveBeenCalledTimes(1)
    } finally {
      console.restore()
    }
  })

  test('a failed send does not block later sends', async () => {
    const batches: LogEntry[][] = []
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        return batches.length === 1
          ? Promise.reject(new Error('boom'))
          : Promise.resolve()
      }
    })

    await expect(queue.push(entry({ message: 'a' }))).rejects.toThrow('boom')
    await queue.push(entry({ message: 'b' }))
    await queue.flush()

    expect(batches.map(batch => batch[0]?.message)).toEqual(['a', 'b'])
  })

  test('sends the entries waiting behind a failed request without a flush', async () => {
    const batches: LogEntry[][] = []
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      name: 'Test',
      send: entries => {
        batches.push(entries)
        return batches.length === 1
          ? Promise.reject(new Error('boom'))
          : Promise.resolve()
      }
    })

    const pushA = queue.push(entry({ message: 'a' }))
    queue.push(entry({ message: 'b' }))
    queue.push(entry({ message: 'c' }))
    await expect(pushA).rejects.toThrow('boom')

    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a'],
      ['b', 'c']
    ])
  })

  test('a send that throws synchronously rejects its push and the queue keeps sending', async () => {
    let calls = 0
    const sent: string[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      name: 'Test',
      send: entries => {
        calls += 1
        if (calls === 1) {
          throw new Error('body failed')
        }
        sent.push(...entries.map(item => item.message))
        return Promise.resolve()
      }
    })

    await expect(queue.push(entry({ message: 'a' }))).rejects.toThrow(
      'body failed'
    )
    await queue.push(entry({ message: 'b' }))

    expect(sent).toEqual(['b'])
  })

  test('reports the failure of a request the queue started on its own', async () => {
    const batches: LogEntry[][] = []
    const slow = deferred()
    const onError = mock((_error: unknown) => {})
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      name: 'Test',
      onError,
      send: entries => {
        batches.push(entries)
        return batches.length === 1
          ? slow.promise
          : Promise.reject(new Error('boom'))
      }
    })

    queue.push(entry({ message: 'a' }))
    queue.push(entry({ message: 'b' }))
    slow.resolve()
    await queue.flush()

    expect(onError).toHaveBeenCalledTimes(1)
    const [reported] = onError.mock.calls[0] ?? []
    expect(String(reported)).toContain('boom')
    expect(batches.map(batch => batch.map(item => item.message))).toEqual([
      ['a'],
      ['b']
    ])
  })

  test('an entry that onError logs after a failed request waits for a full batch or a flush', async () => {
    const batches: string[][] = []
    let failures = 0
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 2,
      name: 'Test',
      onError: () => {
        failures += 1
        if (failures === 1) {
          queue.push(entry({ message: 'failure logged' }))
        }
      },
      send: entries => {
        batches.push(entries.map(item => item.message))
        return Promise.reject(new Error('down'))
      }
    })

    queue.push(entry({ message: 'a' }))
    const first = queue.push(entry({ message: 'b' }))
    queue.push(entry({ message: 'c' }))
    queue.push(entry({ message: 'd' }))
    await expect(first).rejects.toThrow('down')

    expect(batches).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ])
    expect(failures).toBe(1)

    await expect(queue.flush()).rejects.toThrow('down')

    expect(batches).toEqual([['a', 'b'], ['c', 'd'], ['failure logged']])
    expect(failures).toBe(1)
  })

  test('carries a drop count the stderr rate limit holds back into the next report', async () => {
    const console = spyConsole(['error'])
    const pending: Deferred[] = []
    try {
      const queue = createBatchQueue({
        flushIntervalMs: 60_000,
        maxBatchSize: 1,
        maxPendingBatches: 1,
        name: 'Test',
        send: () => {
          const next = deferred()
          pending.push(next)
          return next.promise
        }
      })
      const release = async (): Promise<void> => {
        pending.shift()?.resolve()
        await sleep(5)
      }
      queue.push(entry({ message: 'a' }))
      await sleep(5)
      for (const message of ['b', 'c', 'd']) {
        queue.push(entry({ message }))
      }
      await release()
      for (const message of ['e', 'f', 'g']) {
        queue.push(entry({ message }))
      }
      await release()
      setSystemTime(new Date(Date.now() + 6000))
      for (const message of ['h', 'i']) {
        queue.push(entry({ message }))
      }
      await release()

      const drops = console.spies.error.mock.calls
        .map(call => String(call[0]))
        .filter(message => message.includes('dropped'))
      expect(drops).toHaveLength(2)
      expect(drops.at(-1)).toContain('3 entries dropped')
    } finally {
      setSystemTime()
      console.restore()
      for (const next of pending) {
        next.resolve()
      }
    }
  })

  test('reports drops on stderr right after a failure report', async () => {
    const console = spyConsole(['error'])
    const pending: PromiseWithResolvers<void>[] = []
    try {
      const queue = createBatchQueue({
        flushIntervalMs: 60_000,
        maxBatchSize: 1,
        maxPendingBatches: 1,
        name: 'Test',
        send: () => {
          const next: PromiseWithResolvers<void> = Promise.withResolvers()
          pending.push(next)
          return next.promise
        }
      })
      queue.push(entry({ message: 'a' }))
      await sleep(5)
      queue.push(entry({ message: 'b' }))
      await sleep(5)
      pending.shift()?.resolve()
      await sleep(5)
      queue.push(entry({ message: 'c' }))
      queue.push(entry({ message: 'd' }))
      pending.shift()?.reject(new Error('down'))
      await sleep(5)

      const messages = console.spies.error.mock.calls.map(call =>
        String(call[0])
      )
      expect(messages.some(message => message.includes('down'))).toBe(true)
      expect(
        messages.some(message => message.includes('1 entries dropped'))
      ).toBe(true)
    } finally {
      console.restore()
      for (const next of pending) {
        next.resolve()
      }
    }
  })
})

describe('createHttpTransport', () => {
  test('close() flushes and then drops later entries', async () => {
    const stub = stubFetch([{ status: 200 }])
    try {
      const transport = createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'Test',
        options: { maxBatchSize: 10 },
        url: 'https://ingest.example/v1'
      })
      transport.log('INFO', 'a')
      transport.log('INFO', 'b')
      const closing = transport.close()
      transport.log('INFO', 'c')
      await closing
      await transport.flush()

      expect(stub.calls).toHaveLength(1)
      const sent = JSON.parse(stub.calls[0]?.body ?? '[]') as {
        message: string
      }[]
      expect(sent.map(item => item.message)).toEqual(['a', 'b'])

      transport.log('INFO', 'd')
      await transport.flush()
      expect(stub.calls).toHaveLength(1)

      await expect(transport.close()).resolves.toBeUndefined()
      expect(stub.calls).toHaveLength(1)
    } finally {
      stub.restore()
    }
  })

  test('rejects a maxBatchSize or maxEntriesPerRequest that is not a positive integer', () => {
    const stub = stubFetch([{ status: 200 }])
    try {
      for (const name of ['maxBatchSize', 'maxEntriesPerRequest']) {
        for (const value of [0, -1, 1.5, Number.NaN]) {
          expect(() =>
            createHttpTransport({
              body: entries => JSON.stringify(entries),
              headers: {},
              name: 'Test',
              options: { [name]: value },
              url: 'https://ingest.example/v1'
            })
          ).toThrow(name)
        }
      }
    } finally {
      stub.restore()
    }
  })

  test('rejects a maxPendingBatches that is not a positive integer', () => {
    const stub = stubFetch([{ status: 200 }])
    try {
      for (const value of [0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() =>
          createHttpTransport({
            body: entries => JSON.stringify(entries),
            headers: {},
            name: 'Test',
            options: { maxPendingBatches: value },
            url: 'https://ingest.example/v1'
          })
        ).toThrow('maxPendingBatches')
      }
    } finally {
      stub.restore()
    }
  })

  test('rejects a retries value that is not a non-negative integer', () => {
    const stub = stubFetch([{ status: 200 }])
    try {
      for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() =>
          createHttpTransport({
            body: entries => JSON.stringify(entries),
            headers: {},
            name: 'Test',
            options: { retries: value },
            url: 'https://ingest.example/v1'
          })
        ).toThrow('retries')
      }
    } finally {
      stub.restore()
    }
  })

  test('rejects a non-finite or out-of-range timeout or flushIntervalMs', () => {
    const stub = stubFetch([{ status: 200 }])
    try {
      const badValues: Record<string, number[]> = {
        flushIntervalMs: [-1, 2 ** 31, Number.NaN, Number.POSITIVE_INFINITY],
        timeout: [
          0,
          -5,
          1.5,
          2 ** 31,
          2 ** 32,
          Number.NaN,
          Number.POSITIVE_INFINITY
        ]
      }
      for (const [name, values] of Object.entries(badValues)) {
        for (const value of values) {
          expect(() =>
            createHttpTransport({
              body: entries => JSON.stringify(entries),
              headers: {},
              name: 'Test',
              options: { [name]: value },
              url: 'https://ingest.example/v1'
            })
          ).toThrow(name)
        }
      }

      const validOptions = [
        { flushIntervalMs: 0, maxPendingBatches: 1, retries: 0, timeout: 1 },
        { flushIntervalMs: 2_147_483_647, timeout: 2_147_483_647 },
        { flushIntervalMs: 0.5 }
      ]
      for (const options of validOptions) {
        expect(() =>
          createHttpTransport({
            body: entries => JSON.stringify(entries),
            headers: {},
            name: 'Test',
            options,
            url: 'https://ingest.example/v1'
          })
        ).not.toThrow()
      }
    } finally {
      stub.restore()
    }
  })
})

const fakeKey = (): string => ['test', 'key', 'x'.repeat(8)].join('-')

const creationMessage = (create: () => unknown): string => {
  try {
    create()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the transport factory to throw')
}

const headerMessage = (headers: Record<string, string>): string =>
  creationMessage(() =>
    createHttpTransport({
      body: () => '',
      headers,
      name: 'Test',
      options: {},
      url: 'https://ingest.test/v1'
    })
  )

const expectNoPartOf = (message: string, parts: string[]): void => {
  for (const part of parts) {
    expect(part.length).toBeGreaterThan(0)
    expect(message).not.toContain(part)
  }
}

describe('headers checked at creation', () => {
  test.each([
    ['a line break', '\n'],
    ['a NUL', '\0'],
    ['a character above U+00FF', String.fromCodePoint(0x1_00)]
  ])('rejects a value holding %s without printing it', (_label, bad) => {
    const head = fakeKey()
    const tail = fakeKey().toUpperCase()
    const message = headerMessage({ 'X-Token': `${head}${bad}${tail}` })

    expect(message).toContain("'X-Token'")
    expect(message).toContain('not valid in an HTTP header')
    expectNoPartOf(message, [head, tail])
  })

  test.each(['bad name', ''])('rejects the header name %p', name => {
    const message = headerMessage({ [name]: 'x' })

    expect(message).toContain(`header name '${name}'`)
    expect(message).toContain('not a valid HTTP header name')
  })

  // fetch trims leading and trailing whitespace, a trailing newline included,
  // so these values reach the backend intact.
  test.each([
    ['leading and trailing spaces', (key: string) => `  ${key}  `],
    ['a trailing newline', (key: string) => `${key}\n`]
  ])('accepts a value with %s', (_label, wrap) => {
    expect(() =>
      createHttpTransport({
        body: () => '',
        headers: { 'X-Token': wrap(fakeKey()) },
        name: 'Test',
        options: {},
        url: 'https://ingest.test/v1'
      })
    ).not.toThrow()
  })

  test('a built-in adapter rejects a bad header at creation', () => {
    const head = fakeKey()
    const tail = fakeKey().toUpperCase()
    const datadog = creationMessage(() =>
      createDatadogTransport({ apiKey: `${head}\n${tail}` })
    )
    expect(datadog).toContain('Datadog transport')
    expect(datadog).toContain("'DD-API-KEY'")
    expectNoPartOf(datadog, [head, tail])

    const loki = creationMessage(() =>
      createLokiTransport({
        tenantId: 'tenant-head\ntenant-tail',
        url: 'http://loki.test'
      })
    )
    expect(loki).toContain('Loki transport')
    expect(loki).toContain("'X-Scope-OrgID'")
    expectNoPartOf(loki, ['tenant-head', 'tenant-tail'])
  })
})

const transportWith = (
  options: BatchTransportOptions,
  rejected?: HttpTransportInput['rejected']
) =>
  createHttpTransport({
    body: entries => JSON.stringify(entries),
    headers: {},
    name: 'Test',
    options: { onError: () => {}, retries: 0, ...options },
    rejected,
    url: 'https://ingest.example/v1'
  })

const quiet = (): void => {}

/** Logs `count` entries; a log that fills a batch may start a send that rejects. */
const logMany = (
  transport: ReturnType<typeof transportWith>,
  count: number
): void => {
  for (let index = 0; index < count; index += 1) {
    transport.log('INFO', `entry ${index}`)?.catch(quiet)
  }
}

describe('a Retry-After answer', () => {
  const ONE_HOUR = { headers: { 'retry-after': '3600' }, status: 429 }

  test('a Retry-After above 30 seconds ends the batch without retrying', async () => {
    const stub = stubFetch([ONE_HOUR])
    const startedAt = performance.now()
    try {
      const transport = transportWith({ retries: 2 })
      logMany(transport, 1)

      const error = await transport.flush().catch((reason: unknown) => reason)

      expect(stub.calls).toHaveLength(1)
      expect((error as Error).message).toContain('HTTP 429')
      expect(performance.now() - startedAt).toBeLessThan(1000)
      await transport.close().catch(quiet)
    } finally {
      stub.restore()
    }
  })

  test('no send starts on its own while the hold lasts', async () => {
    const stub = stubFetch([ONE_HOUR, { status: 200 }])
    try {
      const transport = transportWith({ flushIntervalMs: 10, maxBatchSize: 2 })
      logMany(transport, 2)
      await waitFor(() => stub.calls.length === 1)

      logMany(transport, 2)
      await sleep(100)

      expect(stub.calls).toHaveLength(1)
      await transport.close().catch(quiet)
    } finally {
      stub.restore()
    }
  })

  test('flush() still sends during a hold, and a delivery lifts it', async () => {
    const stub = stubFetch([ONE_HOUR, { status: 200 }])
    try {
      const transport = transportWith({ flushIntervalMs: 10, maxBatchSize: 2 })
      logMany(transport, 2)
      await waitFor(() => stub.calls.length === 1)
      logMany(transport, 2)

      await transport.flush()
      expect(stub.calls).toHaveLength(2)

      logMany(transport, 2)
      await waitFor(() => stub.calls.length === 3)
      expect(stub.calls).toHaveLength(3)
      await transport.close().catch(quiet)
    } finally {
      stub.restore()
    }
  })

  test('the hold ends when Retry-After says', async () => {
    const stub = stubFetch([
      { headers: { 'retry-after': '1' }, status: 429 },
      { status: 200 }
    ])
    try {
      const transport = transportWith({ flushIntervalMs: 10, maxBatchSize: 2 })
      logMany(transport, 2)
      await waitFor(() => stub.calls.length === 1)
      logMany(transport, 2)

      await sleep(300)
      expect(stub.calls).toHaveLength(1)

      await sleep(900)
      await waitFor(() => stub.calls.length === 2)
      expect(stub.calls).toHaveLength(2)
      await transport.close().catch(quiet)
    } finally {
      stub.restore()
    }
  })

  test('entries beyond the waiting bound are dropped during a hold', async () => {
    const stub = stubFetch([ONE_HOUR])
    const onDropped = mock((_info: { count: number; reason: string }) => {})
    try {
      const transport = transportWith({
        flushIntervalMs: 10,
        maxBatchSize: 1,
        maxPendingBatches: 2,
        onDropped
      })
      logMany(transport, 1)
      await waitFor(() => onDropped.mock.calls.length === 1)
      expect(stub.calls).toHaveLength(1)
      expect(onDropped.mock.calls).toEqual([
        [{ count: 1, reason: 'send-failed' }]
      ])

      logMany(transport, 4)

      expect(onDropped.mock.calls.slice(1)).toEqual([
        [{ count: 1, reason: 'queue-full' }],
        [{ count: 1, reason: 'queue-full' }]
      ])
      expect(stub.calls).toHaveLength(1)
      await transport.close().catch(quiet)
    } finally {
      stub.restore()
    }
  })

  test('a drop during a hold reaches onError when it happens', async () => {
    const stub = stubFetch([ONE_HOUR])
    const onError = mock((_error: unknown) => {})
    const onDropped = mock((_info: { count: number; reason: string }) => {})
    try {
      const transport = transportWith({
        flushIntervalMs: 10,
        maxBatchSize: 1,
        maxPendingBatches: 1,
        onDropped,
        onError
      })
      logMany(transport, 1)
      await waitFor(() => onDropped.mock.calls.length === 1)
      onError.mockClear()

      logMany(transport, 2)
      await sleep(10)

      expect(onDropped.mock.calls.slice(1)).toEqual([
        [{ count: 1, reason: 'queue-full' }]
      ])
      expect(
        onError.mock.calls.map(([error]) => (error as Error).message)
      ).toEqual([
        '[logixlysia] Test transport: 1 entries dropped while 1 were already waiting'
      ])
      await transport.close().catch(quiet)
    } finally {
      stub.restore()
    }
  })

  test('drops during a hold reach onError at most once every five seconds', async () => {
    const stub = stubFetch([ONE_HOUR])
    const onError = mock((_error: unknown) => {})
    const onDropped = mock((_info: { count: number; reason: string }) => {})
    try {
      const transport = transportWith({
        flushIntervalMs: 10,
        maxBatchSize: 1,
        maxPendingBatches: 1,
        onDropped,
        onError
      })
      logMany(transport, 1)
      await waitFor(() => onDropped.mock.calls.length === 1)
      onError.mockClear()

      logMany(transport, 3)
      await sleep(10)
      expect(
        onError.mock.calls.map(([error]) => (error as Error).message)
      ).toEqual([
        '[logixlysia] Test transport: 1 entries dropped while 1 were already waiting'
      ])

      setSystemTime(new Date(Date.now() + 6000))
      logMany(transport, 1)
      await sleep(10)
      expect(
        onError.mock.calls.map(([error]) => (error as Error).message)
      ).toEqual([
        '[logixlysia] Test transport: 1 entries dropped while 1 were already waiting',
        '[logixlysia] Test transport: 2 entries dropped while 1 were already waiting'
      ])
      await transport.close().catch(quiet)
    } finally {
      setSystemTime()
      stub.restore()
    }
  })

  test('a timer flush waiting on a send starts no send once that send sets a hold', async () => {
    const first: PromiseWithResolvers<void> = Promise.withResolvers()
    const sends: number[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 10,
      maxBatchSize: 2,
      name: 'Test',
      onError: quiet,
      send: entries => {
        sends.push(entries.length)
        return sends.length === 1 ? first.promise : Promise.resolve()
      }
    })
    queue.push(entry({ message: 'a' }))?.catch(quiet)
    queue.push(entry({ message: 'b' }))?.catch(quiet)
    // Waits in the buffer; the timer fires while the first batch is on the wire.
    queue.push(entry({ message: 'c' }))
    await sleep(50)

    first.reject(
      Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', {
        value: 3_600_000
      })
    )
    await sleep(50)

    expect(sends).toEqual([2])
    await queue.close().catch(quiet)
    expect(sends).toEqual([2, 1])
  })

  test('with concurrent requests, a hold one batch sets stops new sends beside the others', async () => {
    const answers: PromiseWithResolvers<void>[] = []
    const sends: string[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 10,
      maxBatchSize: 1,
      maxConcurrentRequests: 3,
      name: 'Test',
      onError: quiet,
      send: entries => {
        sends.push(entries.map(each => each.message).join(','))
        const answer: PromiseWithResolvers<void> = Promise.withResolvers()
        answers.push(answer)
        return answer.promise
      }
    })
    queue.push(entry({ message: 'a' }))?.catch(quiet)
    queue.push(entry({ message: 'b' }))?.catch(quiet)
    await waitFor(() => sends.length === 2)
    expect(sends).toEqual(['a', 'b'])

    answers[0]?.reject(
      Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', {
        value: 3_600_000
      })
    )
    await sleep(10)
    // A slot is free and 'b' is still in flight, but the hold keeps 'c' and 'd' waiting.
    queue.push(entry({ message: 'c' }))?.catch(quiet)
    queue.push(entry({ message: 'd' }))?.catch(quiet)
    await sleep(50)
    expect(sends).toEqual(['a', 'b'])

    const closed = queue.close().catch(quiet)
    await waitFor(() => sends.length === 3)
    expect(sends).toEqual(['a', 'b', 'c,d'])
    for (const answer of answers) {
      answer.resolve()
    }
    await closed
  })

  test('a delivery already on the wire when the 429 came does not lift the hold', async () => {
    const answers: PromiseWithResolvers<void>[] = []
    const sends: string[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 20,
      maxBatchSize: 10,
      maxConcurrentRequests: 2,
      maxEntriesPerRequest: 1,
      name: 'Test',
      onError: quiet,
      send: entries => {
        sends.push(entries.map(each => each.message).join(','))
        const answer: PromiseWithResolvers<void> = Promise.withResolvers()
        answers.push(answer)
        return answer.promise
      }
    })
    queue.push(entry({ message: 'a' }))
    queue.push(entry({ message: 'b' }))
    await waitFor(() => sends.length === 2)
    expect(sends).toEqual(['a', 'b'])

    answers[0]?.reject(
      Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', {
        value: 3_600_000
      })
    )
    await sleep(10)
    answers[1]?.resolve()
    await sleep(10)
    queue.push(entry({ message: 'c' }))
    await sleep(100)

    expect(sends).toEqual(['a', 'b'])
    const closed = queue.close().catch(quiet)
    await waitFor(() => sends.length === 3)
    for (const answer of answers) {
      answer.resolve()
    }
    await closed
  })

  test('a delivery that lifts the hold lets the timer send again', async () => {
    const answers: PromiseWithResolvers<void>[] = []
    const sends: string[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 20,
      maxBatchSize: 10,
      maxConcurrentRequests: 2,
      maxEntriesPerRequest: 1,
      name: 'Test',
      onError: quiet,
      send: entries => {
        sends.push(entries.map(each => each.message).join(','))
        const answer: PromiseWithResolvers<void> = Promise.withResolvers()
        answers.push(answer)
        return answer.promise
      }
    })
    queue.push(entry({ message: 'a' }))
    await waitFor(() => sends.length === 1)

    answers[0]?.reject(
      Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', {
        value: 3_600_000
      })
    )
    await sleep(10)
    queue.push(entry({ message: 'b' }))
    const flushed = queue.flush()
    await waitFor(() => sends.length === 2)
    answers[1]?.resolve()
    await flushed
    queue.push(entry({ message: 'c' }))

    await waitFor(() => sends.length === 3)
    expect(sends).toEqual(['a', 'b', 'c'])
    for (const answer of answers) {
      answer.resolve()
    }
    await queue.close()
  })

  test('a retry that starts after the hold began and is delivered lifts it', async () => {
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    const answers: PromiseWithResolvers<void>[] = []
    const sends: string[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 20,
      maxBatchSize: 10,
      maxConcurrentRequests: 2,
      maxEntriesPerRequest: 1,
      name: 'Test',
      onError: quiet,
      send: async (entries, retry) => {
        sends.push(entries.map(each => each.message).join(','))
        if (entries[0]?.message === 'b') {
          await gate.promise
          // The wait before a retry; the next attempt starts after it.
          await retry.sleep(1)
          return
        }
        const answer: PromiseWithResolvers<void> = Promise.withResolvers()
        answers.push(answer)
        return answer.promise
      }
    })
    queue.push(entry({ message: 'a' }))
    queue.push(entry({ message: 'b' }))
    await waitFor(() => sends.length === 2)

    answers[0]?.reject(
      Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', {
        value: 3_600_000
      })
    )
    await sleep(10)
    gate.resolve()
    await sleep(20)
    queue.push(entry({ message: 'c' }))

    await waitFor(() => sends.length === 3)
    expect(sends).toEqual(['a', 'b', 'c'])
    for (const answer of answers) {
      answer.resolve()
    }
    await queue.close()
  })

  test('a shorter Retry-After does not cut a longer hold short', async () => {
    const answers: PromiseWithResolvers<void>[] = []
    const sends: string[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 10_000,
      maxBatchSize: 1,
      maxConcurrentRequests: 2,
      name: 'Test',
      onError: quiet,
      send: entries => {
        sends.push(entries.map(each => each.message).join(','))
        const answer: PromiseWithResolvers<void> = Promise.withResolvers()
        answers.push(answer)
        return answer.promise
      }
    })
    queue.push(entry({ message: 'a' }))?.catch(quiet)
    queue.push(entry({ message: 'b' }))?.catch(quiet)
    await waitFor(() => sends.length === 2)

    answers[0]?.reject(
      Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', {
        value: 3_600_000
      })
    )
    await sleep(10)
    answers[1]?.reject(
      Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', {
        value: 20
      })
    )
    await sleep(60)
    queue.push(entry({ message: 'c' }))?.catch(quiet)
    await sleep(50)

    expect(sends).toEqual(['a', 'b'])
    const closed = queue.close().catch(quiet)
    await waitFor(() => sends.length === 3)
    for (const answer of answers) {
      answer.resolve()
    }
    await closed
  })

  test('a send that ends with a full batch waiting starts no send during the hold', async () => {
    const first: PromiseWithResolvers<void> = Promise.withResolvers()
    const sends: number[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 10_000,
      maxBatchSize: 2,
      name: 'Test',
      onError: quiet,
      send: entries => {
        sends.push(entries.length)
        return sends.length === 1 ? first.promise : Promise.resolve()
      }
    })
    queue.push(entry({ message: 'a' }))
    queue.push(entry({ message: 'b' }))?.catch(quiet)
    // A full batch waits while the first is on the wire.
    queue.push(entry({ message: 'c' }))
    queue.push(entry({ message: 'd' }))

    first.reject(
      Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', {
        value: 3_600_000
      })
    )
    await sleep(50)

    expect(sends).toEqual([2])
    await queue.close()
    expect(sends).toEqual([2, 2])
  })

  test('a send a log started stops at a hold its first batch set', async () => {
    const sends: string[] = []
    const queue = createBatchQueue({
      flushIntervalMs: 10_000,
      maxBatchSize: 3,
      maxEntriesPerRequest: 1,
      name: 'Test',
      onError: quiet,
      send: entries => {
        sends.push(entries.map(each => each.message).join(','))
        return sends.length === 1
          ? Promise.reject(
              Object.defineProperty(new Error('HTTP 429'), 'retryAfterMs', {
                value: 3_600_000
              })
            )
          : Promise.resolve()
      }
    })
    queue.push(entry({ message: 'a' }))
    queue.push(entry({ message: 'b' }))
    const failed = await queue
      .push(entry({ message: 'c' }))
      ?.catch((error: unknown) => error)

    expect((failed as Error).message).toBe('HTTP 429')
    expect(sends).toEqual(['a'])
    await queue.close()
    expect(sends).toEqual(['a', 'b', 'c'])
  })
})

describe('onDropped', () => {
  interface Dropped {
    count: number
    reason: 'closed' | 'queue-full' | 'rejected' | 'send-failed'
  }

  test('reports each entry that does not fit in the waiting bound', async () => {
    const stuck = deferred()
    const onDropped = mock((_info: Dropped) => {})
    const queue = createBatchQueue({
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      maxPendingBatches: 2,
      name: 'Test',
      onDropped,
      onError: () => {},
      send: () => stuck.promise
    })

    for (const message of ['a', 'b', 'c', 'd', 'e']) {
      queue.push(entry({ message }))
    }

    expect(onDropped.mock.calls).toEqual([
      [{ count: 1, reason: 'queue-full' }],
      [{ count: 1, reason: 'queue-full' }]
    ])

    stuck.resolve()
    await queue.flush()
  })

  test('reports the whole batch when a flush() fails', async () => {
    const stub = stubFetch([{ status: 400 }])
    const onDropped = mock((_info: Dropped) => {})
    try {
      const transport = transportWith({ maxBatchSize: 10, onDropped })
      for (const message of ['a', 'b', 'c']) {
        transport.log('INFO', message)
      }

      await expect(transport.flush()).rejects.toThrow('HTTP 400')

      expect(onDropped.mock.calls).toEqual([
        [{ count: 3, reason: 'send-failed' }]
      ])
    } finally {
      stub.restore()
    }
  })

  test('reports entries a successful response rejected, once, without failing flush()', async () => {
    const stub = stubFetch([{ body: '{"rejected":2}', status: 200 }])
    const onDropped = mock((_info: Dropped) => {})
    const onError = mock((_error: unknown) => {})
    try {
      const transport = transportWith(
        { maxBatchSize: 10, onDropped, onError },
        () => ({ count: 2, detail: 'attribute too long' })
      )
      for (const message of ['a', 'b', 'c']) {
        transport.log('INFO', message)
      }

      await transport.flush()

      expect(stub.calls).toHaveLength(1)
      expect(onDropped.mock.calls).toEqual([[{ count: 2, reason: 'rejected' }]])
      expect(onError).toHaveBeenCalledTimes(1)
      const [error] = onError.mock.calls[0] ?? []
      expect((error as Error).message).toBe(
        '[logixlysia] Test transport: backend rejected 2 of 3 entries — attribute too long'
      )
    } finally {
      stub.restore()
    }
  })

  test('reports no more rejected entries than the batch held', async () => {
    const stub = stubFetch([{ body: '{}', status: 200 }])
    const onDropped = mock((_info: Dropped) => {})
    try {
      const transport = transportWith({ maxBatchSize: 10, onDropped }, () => ({
        count: 50
      }))
      transport.log('INFO', 'a')
      transport.log('INFO', 'b')

      await transport.flush()

      expect(onDropped.mock.calls).toEqual([[{ count: 2, reason: 'rejected' }]])
    } finally {
      stub.restore()
    }
  })

  test('does not call the hook for a body that is not JSON', async () => {
    const stub = stubFetch([{ body: 'OK', status: 200 }])
    const onDropped = mock((_info: Dropped) => {})
    const onError = mock((_error: unknown) => {})
    const rejected = mock(() => ({ count: 1 }))
    try {
      const transport = transportWith(
        { maxBatchSize: 10, onDropped, onError },
        rejected
      )
      transport.log('INFO', 'a')

      await transport.flush()

      expect(rejected).not.toHaveBeenCalled()
      expect(onDropped).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
    } finally {
      stub.restore()
    }
  })

  test.each([
    ['undefined', undefined],
    ['a zero count', { count: 0 }],
    ['a NaN count', { count: Number.NaN }],
    ['a fractional count', { count: 1.9 }]
  ])('reports nothing when the hook returns %s', async (_name, result) => {
    const stub = stubFetch([{ body: '{}', status: 200 }])
    const onDropped = mock((_info: Dropped) => {})
    const onError = mock((_error: unknown) => {})
    try {
      const transport = transportWith(
        { maxBatchSize: 10, onDropped, onError },
        () => result
      )
      transport.log('INFO', 'a')

      await transport.flush()

      expect(onDropped).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
    } finally {
      stub.restore()
    }
  })

  test('parses a success body of about 200 KiB and reports its rejection', async () => {
    const body = JSON.stringify({ pad: 'x'.repeat(200 * 1024) })
    const stub = stubFetch([{ body, status: 200 }])
    const onDropped = mock((_info: Dropped) => {})
    const rejected = mock((_response: unknown) => ({ count: 1 }))
    try {
      const transport = transportWith({ maxBatchSize: 10, onDropped }, rejected)
      transport.log('INFO', 'a')

      await transport.flush()

      expect(rejected).toHaveBeenCalledTimes(1)
      expect(onDropped.mock.calls).toEqual([[{ count: 1, reason: 'rejected' }]])
    } finally {
      stub.restore()
    }
  })

  test('does not parse a success body longer than 1 MiB', async () => {
    const body = JSON.stringify({ pad: 'x'.repeat(1_048_576 + 1024) })
    const stub = stubFetch([{ body, status: 200 }])
    const onDropped = mock((_info: Dropped) => {})
    const onError = mock((_error: unknown) => {})
    const rejected = mock((_response: unknown) => ({ count: 1 }))
    try {
      const transport = transportWith(
        { maxBatchSize: 10, onDropped, onError },
        rejected
      )
      transport.log('INFO', 'a')

      await transport.flush()

      expect(rejected).not.toHaveBeenCalled()
      expect(onDropped).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
    } finally {
      stub.restore()
    }
  })

  test.each([
    ['exactly 1 MiB', 1_048_576, 1],
    ['one byte over 1 MiB', 1_048_577, 0]
  ])(
    'treats a success body of %s against the limit',
    async (_name, byteLength, expectedCalls) => {
      const padding = 'x'.repeat(byteLength - '{"pad":""}'.length)
      const body = JSON.stringify({ pad: padding })
      expect(new TextEncoder().encode(body).byteLength).toBe(byteLength)
      const stub = stubFetch([{ body, status: 200 }])
      const rejected = mock((_response: unknown) => ({ count: 1 }))
      try {
        const transport = transportWith({ maxBatchSize: 10 }, rejected)
        transport.log('INFO', 'a')

        await transport.flush()

        expect(rejected).toHaveBeenCalledTimes(expectedCalls)
      } finally {
        stub.restore()
      }
    }
  )

  test.each([
    ['about 200 KiB', 200 * 1024, 1],
    ['more than 1 MiB', 1_048_576 + 1024, 0]
  ])(
    'applies the same limit to a body of %s delivered in 16 KiB chunks',
    async (_name, padLength, expectedCalls) => {
      const chunkSize = 16 * 1024
      const bytes = new TextEncoder().encode(
        JSON.stringify({ pad: 'x'.repeat(padLength) })
      )
      const original = globalThis.fetch
      globalThis.fetch = (() => {
        let offset = 0
        return Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              pull: controller => {
                if (offset >= bytes.length) {
                  controller.close()
                  return
                }
                controller.enqueue(bytes.slice(offset, offset + chunkSize))
                offset += chunkSize
              }
            }),
            { status: 200 }
          )
        )
      }) as unknown as typeof fetch
      const onDropped = mock((_info: Dropped) => {})
      const rejected = mock((_response: unknown) => ({ count: 1 }))
      try {
        const transport = transportWith(
          { maxBatchSize: 10, onDropped },
          rejected
        )
        transport.log('INFO', 'a')

        await transport.flush()

        expect(rejected).toHaveBeenCalledTimes(expectedCalls)
        expect(onDropped.mock.calls).toEqual(
          expectedCalls === 1 ? [[{ count: 1, reason: 'rejected' }]] : []
        )
      } finally {
        globalThis.fetch = original
      }
    }
  )

  test('reports nothing and still resolves flush() when the hook throws', async () => {
    const stub = stubFetch([{ body: '{}', status: 200 }])
    const onDropped = mock((_info: Dropped) => {})
    const onError = mock((_error: unknown) => {})
    try {
      const transport = transportWith(
        { maxBatchSize: 10, onDropped, onError },
        () => {
          throw new Error('bad hook')
        }
      )
      transport.log('INFO', 'a')

      await expect(transport.flush()).resolves.toBeUndefined()

      expect(onDropped).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
    } finally {
      stub.restore()
    }
  })

  test('reports the whole batch when a background send fails', async () => {
    const stub = stubFetch([{ status: 200 }, { status: 400 }])
    const onDropped = mock((_info: Dropped) => {})
    try {
      const transport = transportWith({ maxBatchSize: 2, onDropped })
      transport.log('INFO', 'a')
      const first = transport.log('INFO', 'b')
      transport.log('INFO', 'c')
      transport.log('INFO', 'd')
      await first
      await transport.flush()

      expect(stub.calls).toHaveLength(2)
      expect(onDropped.mock.calls).toEqual([
        [{ count: 2, reason: 'send-failed' }]
      ])
    } finally {
      stub.restore()
    }
  })

  test('counts add up to the entries logged across failed sends', async () => {
    const stub = stubFetch([{ status: 400 }])
    const dropped: Dropped[] = []
    try {
      const transport = transportWith({
        maxBatchSize: 100,
        onDropped: info => {
          dropped.push(info)
        }
      })
      const failBatch = async (size: number): Promise<number> => {
        for (let index = 0; index < size; index += 1) {
          transport.log('INFO', 'x')
        }
        await expect(transport.flush()).rejects.toThrow('HTTP 400')
        return size
      }
      const logged =
        (await failBatch(1)) +
        (await failBatch(2)) +
        (await failBatch(3)) +
        (await failBatch(4)) +
        (await failBatch(5))

      expect(dropped).toHaveLength(5)
      expect(dropped.every(info => info.reason === 'send-failed')).toBe(true)
      expect(dropped.reduce((total, info) => total + info.count, 0)).toBe(
        logged
      )
    } finally {
      stub.restore()
    }
  })

  test('stays silent when a retry delivers the batch', async () => {
    const stub = stubFetch([{ status: 503 }, { status: 200 }])
    const onDropped = mock((_info: Dropped) => {})
    try {
      const transport = transportWith({ onDropped, retries: 1 })
      transport.log('INFO', 'a')
      await transport.flush()

      expect(stub.calls).toHaveLength(2)
      expect(onDropped).not.toHaveBeenCalled()
    } finally {
      stub.restore()
    }
  })

  test('reports a log() after close()', async () => {
    const stub = stubFetch([{ status: 200 }])
    const onDropped = mock((_info: Dropped) => {})
    try {
      const transport = transportWith({ onDropped })
      await transport.close()
      transport.log('INFO', 'late')

      expect(onDropped.mock.calls).toEqual([[{ count: 1, reason: 'closed' }]])
      expect(stub.calls).toHaveLength(0)
    } finally {
      stub.restore()
    }
  })

  test('an onDropped that throws leaves the pipeline running', async () => {
    const stub = stubFetch([{ status: 400 }, { status: 200 }])
    const onDropped = mock((_info: Dropped) => {
      throw new Error('hook failed')
    })
    try {
      const transport = transportWith({ onDropped })
      transport.log('INFO', 'a')
      await expect(transport.flush()).rejects.toThrow('HTTP 400')

      transport.log('INFO', 'b')
      await expect(transport.flush()).resolves.toBeUndefined()

      await transport.close()
      expect(() => transport.log('INFO', 'late')).not.toThrow()
      expect(onDropped).toHaveBeenCalledTimes(2)
      expect(stub.calls).toHaveLength(2)
    } finally {
      stub.restore()
    }
  })
})
