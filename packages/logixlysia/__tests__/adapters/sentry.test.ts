import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { DEFAULT_MAX_BATCH_SIZE } from '../../src/adapters/shared'
import type { LogLevel } from '../../src/interfaces'
import { createSentryTransport } from '../../src/sentry'
import type { SentryTransportOptions } from '../../src/sentry'
import type { FetchCall } from './helpers'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
  SENTRY_DSN: undefined,
  SENTRY_ENVIRONMENT: undefined,
  SENTRY_RELEASE: undefined
}

const DSN = 'https://publickey@o123.ingest.sentry.io/456'
const TRACE_ID_HEX = /^[0-9a-f]{32}$/u

interface SentryLogItem {
  attributes: Record<string, { type: string; value: unknown }>
  body: string
  level: string
  span_id?: string
  timestamp: number
  trace_id: string
}

const sentItem = async (
  meta: Record<string, unknown>
): Promise<SentryLogItem | undefined> => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch()
  try {
    const transport = createSentryTransport({ dsn: DSN })
    transport.log('INFO', 'traced', meta)
    await transport.flush()
    return parseEnvelope(stub.calls[0]?.body ?? '').items[0]
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const parseEnvelope = (
  body: string
): { header: unknown; itemHeader: unknown; items: SentryLogItem[] } => {
  const [header, itemHeader, payload] = body.split('\n')
  return {
    header: JSON.parse(header ?? '{}'),
    itemHeader: JSON.parse(itemHeader ?? '{}'),
    items: (JSON.parse(payload ?? '{}') as { items: SentryLogItem[] }).items
  }
}

describe('logixlysia/sentry', () => {
  test('throws without a DSN', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createSentryTransport()).toThrow('SENTRY_DSN')
    } finally {
      restoreEnv()
    }
  })

  test('throws on a malformed DSN', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() =>
        createSentryTransport({ dsn: 'https://sentry.io/' })
      ).toThrow('invalid DSN')
    } finally {
      restoreEnv()
    }
  })

  test('throws on a DSN missing a project id without echoing the DSN', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      let thrown: Error | undefined
      try {
        createSentryTransport({ dsn: 'https://fakekey123@sentry.example.com' })
      } catch (error) {
        thrown = error as Error
      }
      expect(thrown).toBeDefined()
      expect(thrown?.message).not.toContain('fakekey123')
    } finally {
      restoreEnv()
    }
  })

  test('sends a log envelope to the project envelope endpoint', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, SENTRY_DSN: DSN })
    const stub = stubFetch()
    try {
      const transport = createSentryTransport({
        environment: 'production',
        tags: { team: 'backend' }
      })
      transport.log('ERROR', 'boom', {
        durationMs: 3,
        status: 500
      })
      await transport.flush()

      const [call] = stub.calls
      expect(call?.url).toBe('https://o123.ingest.sentry.io/api/456/envelope/')
      expect(call?.headers['content-type']).toBe(
        'application/x-sentry-envelope'
      )
      expect(call?.headers['x-sentry-auth']).toContain('sentry_key=publickey')

      const { itemHeader, items } = parseEnvelope(call?.body ?? '')
      expect(itemHeader).toMatchObject({
        content_type: 'application/vnd.sentry.items.log+json',
        item_count: 1,
        type: 'log'
      })
      const [item] = items
      expect(item?.body).toBe('boom')
      expect(item?.level).toBe('error')
      expect(item?.trace_id).toMatch(TRACE_ID_HEX)
      expect(item).not.toHaveProperty('span_id')
      expect(item?.attributes['sentry.environment']).toEqual({
        type: 'string',
        value: 'production'
      })
      expect(item?.attributes.team).toEqual({
        type: 'string',
        value: 'backend'
      })
      expect(item?.attributes.status).toEqual({ type: 'integer', value: 500 })
      expect(item?.attributes.durationMs).toEqual({
        type: 'integer',
        value: 3
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sends context.userId as the user.id attribute', async () => {
    const item = await sentItem({ context: { userId: 'user-42' } })

    expect(item?.attributes['user.id']).toEqual({
      type: 'string',
      value: 'user-42'
    })
    expect(item?.attributes['context.userId']).toEqual({
      type: 'string',
      value: 'user-42'
    })
  })

  test('a numeric user id is sent as a string', async () => {
    const item = await sentItem({ context: { userId: 42 } })

    expect(item?.attributes['user.id']).toEqual({
      type: 'string',
      value: '42'
    })
  })

  test('a logged user.id field wins', async () => {
    const item = await sentItem({ context: { userId: 'a' }, user: { id: 'b' } })

    expect(item?.attributes['user.id']).toEqual({ type: 'string', value: 'b' })
  })

  test('no user id, no user.id attribute', async () => {
    const item = await sentItem({ status: 200 })

    expect(Object.hasOwn(item?.attributes ?? {}, 'user.id')).toBe(false)
  })

  test('a masked user id is not sent as user.id', async () => {
    const item = await sentItem({ context: { userId: '[REDACTED]' } })

    expect(Object.hasOwn(item?.attributes ?? {}, 'user.id')).toBe(false)
  })

  test('the environment and release options win over tags', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createSentryTransport({
        dsn: DSN,
        environment: 'production',
        release: '1.2.3',
        tags: {
          'sentry.environment': 'from-tags',
          'sentry.release': 'from-tags',
          team: 'core'
        }
      })
      transport.log('INFO', 'hello')
      await transport.flush()

      const [item] = parseEnvelope(stub.calls[0]?.body ?? '').items
      expect(item?.attributes['sentry.environment']).toEqual({
        type: 'string',
        value: 'production'
      })
      expect(item?.attributes['sentry.release']).toEqual({
        type: 'string',
        value: '1.2.3'
      })
      expect(item?.attributes.team).toEqual({ type: 'string', value: 'core' })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a record field cannot replace the environment or release', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createSentryTransport({
        dsn: DSN,
        environment: 'production',
        release: '1.2.3'
      })
      transport.log('INFO', 'hello', {
        sentry: { environment: 'from-record', release: 'from-record' }
      })
      await transport.flush()

      const [item] = parseEnvelope(stub.calls[0]?.body ?? '').items
      expect(item?.attributes['sentry.environment']).toEqual({
        type: 'string',
        value: 'production'
      })
      expect(item?.attributes['sentry.release']).toEqual({
        type: 'string',
        value: '1.2.3'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a tag names the environment when the option is unset', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createSentryTransport({
        dsn: DSN,
        tags: { 'sentry.environment': 'from-tags' }
      })
      transport.log('INFO', 'hello')
      await transport.flush()

      const [item] = parseEnvelope(stub.calls[0]?.body ?? '').items
      expect(item?.attributes['sentry.environment']).toEqual({
        type: 'string',
        value: 'from-tags'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('keeps a logged __proto__ field in the attributes', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createSentryTransport({
        dsn: DSN,
        environment: 'production'
      })
      transport.log('INFO', 'hello', JSON.parse('{"__proto__":"x","a":1}'))
      await transport.flush()

      const [item] = parseEnvelope(stub.calls[0]?.body ?? '').items
      const attributes = item?.attributes ?? {}
      expect(
        Object.getOwnPropertyDescriptor(attributes, '__proto__')?.value
      ).toEqual({ type: 'string', value: 'x' })
      expect(attributes.a).toEqual({ type: 'integer', value: 1 })
      expect(attributes['sentry.environment']).toEqual({
        type: 'string',
        value: 'production'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('reuses a trace id from the request context', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    const traceId = 'abcdefabcdefabcdefabcdefabcdef12'
    try {
      const transport = createSentryTransport({ dsn: DSN })
      transport.log('INFO', 'traced', {
        context: { trace_id: traceId }
      })
      await transport.flush()

      const { items } = parseEnvelope(stub.calls[0]?.body ?? '')
      expect(items[0]?.trace_id).toBe(traceId)
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sends the span id from the request context with its trace id', async () => {
    const traceId = 'aB'.repeat(16)
    const spanId = 'Cd'.repeat(8)
    const item = await sentItem({
      context: { span_id: spanId, trace_id: traceId }
    })
    expect(item?.trace_id).toBe(traceId.toLowerCase())
    expect(item?.span_id).toBe(spanId.toLowerCase())
  })

  test('sends no span id when the context has only a trace id', async () => {
    const traceId = 'ab'.repeat(16)
    const item = await sentItem({ context: { trace_id: traceId } })
    expect(item?.trace_id).toBe(traceId)
    expect(item).not.toHaveProperty('span_id')
  })

  test('replaces an all-zero trace id and drops the span id with it', async () => {
    const zero = '0'.repeat(32)
    const item = await sentItem({
      context: { span_id: 'cd'.repeat(8), trace_id: zero }
    })
    expect(item?.trace_id).toMatch(TRACE_ID_HEX)
    expect(item?.trace_id).not.toBe(zero)
    expect(item).not.toHaveProperty('span_id')
  })

  test('sends no span id when the span id is all zero', async () => {
    const traceId = 'ab'.repeat(16)
    const item = await sentItem({
      context: { span_id: '0'.repeat(16), trace_id: traceId }
    })
    expect(item?.trace_id).toBe(traceId)
    expect(item).not.toHaveProperty('span_id')
  })

  test('types only safe integers as integer', async () => {
    const item = await sentItem({
      big: 1e21,
      edge: 2 ** 53,
      huge: 2 ** 63,
      neg: -(2 ** 53 - 1),
      ok: 42,
      safe: 2 ** 53 - 1
    })
    expect(item?.attributes.big).toEqual({ type: 'double', value: 1e21 })
    expect(item?.attributes.edge).toEqual({ type: 'double', value: 2 ** 53 })
    expect(item?.attributes.huge).toEqual({ type: 'double', value: 2 ** 63 })
    expect(item?.attributes.neg).toEqual({
      type: 'integer',
      value: -(2 ** 53 - 1)
    })
    expect(item?.attributes.ok).toEqual({ type: 'integer', value: 42 })
    expect(item?.attributes.safe).toEqual({
      type: 'integer',
      value: 2 ** 53 - 1
    })
  })

  test('a throwing getter in the meta does not reject the flush', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createSentryTransport({ dsn: DSN })
      transport.log('INFO', 'x', {
        a: {
          get b() {
            throw new Error('g')
          }
        }
      })
      await expect(transport.flush()).resolves.toBeUndefined()

      expect(stub.calls).toHaveLength(1)
      const { items } = parseEnvelope(stub.calls[0]?.body ?? '')
      expect(items[0]?.attributes['a.b']).toEqual({
        type: 'string',
        value: '[Unserializable]'
      })
      expect(items[0]?.attributes.a).toBeUndefined()
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test.each([{}, { maxEntriesPerRequest: undefined }])(
    'sends at most 100 logs per envelope with the options %p',
    async options => {
      const restoreEnv = stubEnv(CLEAR_ENV)
      const stub = stubFetch()
      try {
        const transport = createSentryTransport({ dsn: DSN, ...options })
        for (let index = 0; index < 121; index += 1) {
          transport.log('INFO', `log ${index}`)
        }
        await transport.flush()

        expect(
          stub.calls.map(call => parseEnvelope(call.body).items.length)
        ).toEqual([DEFAULT_MAX_BATCH_SIZE, 100, 1])
      } finally {
        stub.restore()
        restoreEnv()
      }
    }
  )
})

interface SentryEvent {
  contexts?: { trace?: { span_id: string; trace_id: string } }
  environment?: string
  event_id: string
  exception: {
    values: {
      mechanism?: { handled: boolean; type: string }
      stacktrace?: { frames: Record<string, unknown>[] }
      type: string
      value: string
    }[]
  }
  extra: Record<string, unknown>
  level: string
  logger: string
  message: { formatted: string }
  platform: string
  release?: string
  request?: { method?: string; url?: string }
  tags?: Record<string, string>
  timestamp: number
  user?: { id: string }
}

const itemType = (call: FetchCall): unknown =>
  (JSON.parse(call.body.split('\n')[1] ?? '{}') as { type?: unknown }).type

const eventEnvelopes = (calls: FetchCall[]) =>
  calls
    .filter(call => itemType(call) === 'event')
    .map(call => {
      const lines = call.body.split('\n')
      return {
        header: JSON.parse(lines[0] ?? '{}') as Record<string, unknown>,
        itemHeader: JSON.parse(lines[1] ?? '{}') as Record<string, unknown>,
        lineCount: lines.length,
        payload: JSON.parse(lines[2] ?? '{}') as SentryEvent
      }
    })

const SERVER_ERROR = {
  error: {
    message: 'boom',
    name: 'TypeError',
    stack: [
      'TypeError: boom',
      '    at handler (/app/src/routes.ts:10:5)',
      '    at map (native:1:11)',
      '    at async run (/app/node_modules/elysia/dist/index.mjs:3:7)',
      '    at /app/src/index.ts:2:1'
    ].join('\n')
  },
  status: 500
}

const sentWithIssues = async (
  records: [LogLevel, string, Record<string, unknown>][],
  options: SentryTransportOptions
): Promise<FetchCall[]> => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch()
  try {
    const transport = createSentryTransport({ dsn: DSN, ...options })
    for (const [level, message, meta] of records) {
      transport.log(level, message, meta)
    }
    await transport.flush()
    return stub.calls
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const framesOf = async (message: string, stack: string) => {
  const calls = await sentWithIssues(
    [
      [
        'ERROR',
        message,
        { error: { message, name: 'Error', stack }, status: 500 }
      ]
    ],
    { issues: true }
  )
  return eventEnvelopes(calls)[0]?.payload.exception.values[0]?.stacktrace
    ?.frames
}

const INDEX_FRAME = {
  colno: 1,
  filename: '/app/src/index.ts',
  in_app: true,
  lineno: 2
}

const unreadableStatus = () =>
  Object.defineProperty(new Error('Failed'), 'status', {
    get: () => {
      throw new Error('no response')
    }
  })

const revokedProxy = () => {
  const { proxy, revoke } = Proxy.revocable(new Error('Failed'), {})
  revoke()
  return proxy
}

describe('logixlysia/sentry issues', () => {
  test('sends a server error as an event envelope beside its log', async () => {
    const traceId = 'ab'.repeat(16)
    const spanId = 'cd'.repeat(8)
    const calls = await sentWithIssues(
      [
        [
          'ERROR',
          'boom',
          {
            ...SERVER_ERROR,
            context: { span_id: spanId, trace_id: traceId, userId: 42 },
            request: { method: 'GET', url: 'http://localhost/users/1' }
          }
        ]
      ],
      {
        environment: 'production',
        issues: true,
        release: '1.2.3',
        tags: { team: 'backend' }
      }
    )

    expect(calls).toHaveLength(2)
    expect(
      calls.every(
        call => call.url === 'https://o123.ingest.sentry.io/api/456/envelope/'
      )
    ).toBe(true)
    const logCall = calls.find(call => itemType(call) === 'log')
    expect(parseEnvelope(logCall?.body ?? '').items).toHaveLength(1)

    const [event] = eventEnvelopes(calls)
    expect(event?.lineCount).toBe(3)
    expect(event?.header.dsn).toBe(DSN)
    expect(event?.header.event_id).toMatch(/^[0-9a-f]{32}$/u)
    expect(event?.itemHeader).toEqual({
      content_type: 'application/json',
      type: 'event'
    })
    const payload = event?.payload
    expect(payload?.event_id).toBe(event?.header.event_id as string)
    expect(payload).toMatchObject({
      contexts: { trace: { span_id: spanId, trace_id: traceId } },
      environment: 'production',
      level: 'error',
      logger: 'logixlysia',
      message: { formatted: 'boom' },
      platform: 'node',
      release: '1.2.3',
      request: { method: 'GET', url: 'http://localhost/users/1' },
      tags: { team: 'backend' },
      user: { id: '42' }
    })
    expect(typeof payload?.timestamp).toBe('number')
    expect(payload?.extra.status).toBe(500)
    expect(payload?.exception.values).toEqual([
      {
        mechanism: { handled: true, type: 'generic' },
        stacktrace: {
          frames: [
            {
              colno: 1,
              filename: '/app/src/index.ts',
              in_app: true,
              lineno: 2
            },
            {
              colno: 7,
              filename: '/app/node_modules/elysia/dist/index.mjs',
              function: 'run',
              in_app: false,
              lineno: 3
            },
            {
              colno: 11,
              filename: 'native',
              function: 'map',
              in_app: false,
              lineno: 1
            },
            {
              colno: 5,
              filename: '/app/src/routes.ts',
              function: 'handler',
              in_app: true,
              lineno: 10
            }
          ]
        },
        type: 'TypeError',
        value: 'boom'
      }
    ])
  })

  test('sends an error with no status, as log.error(error) logs it', async () => {
    const calls = await sentWithIssues(
      [['ERROR', 'kaput', { error: { message: 'kaput', name: 'Error' } }]],
      { issues: true }
    )
    const [event] = eventEnvelopes(calls)
    expect(event?.payload.exception.values).toEqual([
      {
        mechanism: { handled: true, type: 'generic' },
        type: 'Error',
        value: 'kaput'
      }
    ])
    expect(event?.payload).not.toHaveProperty('contexts')
    expect(event?.payload).not.toHaveProperty('user')
  })

  test.each([
    { error: { message: 'Missing', status: 404 } },
    { error: { message: 'Missing', status: 404 }, status: 'unknown' },
    { error: { message: 'Failed', status: 500 }, status: 404 }
  ])('sends only the log for a client error: %p', async meta => {
    const calls = await sentWithIssues([['ERROR', meta.error.message, meta]], {
      issues: true
    })
    expect(calls.map(itemType)).toEqual(['log'])
    expect(parseEnvelope(calls[0]?.body ?? '').items).toMatchObject([
      { body: meta.error.message }
    ])
  })

  test.each([
    { error: { message: 'Failed', status: 500 } },
    { error: { message: 'Missing', status: 404 }, status: 500 }
  ])('sends an event beside the log for a server error: %p', async meta => {
    const calls = await sentWithIssues([['ERROR', meta.error.message, meta]], {
      issues: true
    })
    expect(calls.map(itemType).toSorted()).toEqual(['event', 'log'])
  })

  test('the status of the record decides, and that of its error is not read', async () => {
    const calls = await sentWithIssues(
      [['ERROR', 'Failed', { error: unreadableStatus(), status: 500 }]],
      { issues: true }
    )
    expect(calls.map(itemType).toSorted()).toEqual(['event', 'log'])
  })

  test.each([
    ['an unreadable status', unreadableStatus],
    ['a revoked Proxy', revokedProxy]
  ])('%s as the error sends the log alone', async (_name, createError) => {
    const calls = await sentWithIssues(
      [['ERROR', 'Failed', { error: createError() }]],
      { issues: true }
    )
    expect(calls.map(itemType)).toEqual(['log'])
  })

  test('a masked user id sends no user on the event', async () => {
    const calls = await sentWithIssues(
      [
        [
          'ERROR',
          'boom',
          { ...SERVER_ERROR, context: { userId: '[REDACTED]' } }
        ]
      ],
      { issues: true }
    )

    expect(eventEnvelopes(calls)[0]?.payload).not.toHaveProperty('user')
  })

  test.each<[string, [LogLevel, string, Record<string, unknown>], boolean]>([
    ['a 4xx error', ['ERROR', 'nope', { ...SERVER_ERROR, status: 404 }], true],
    ['a warning', ['WARNING', 'slow', SERVER_ERROR], true],
    ['an error record with no error', ['ERROR', 'down', { status: 500 }], true],
    ['a Date as the error', ['ERROR', 'due', { error: new Date(0) }], true],
    ['a server error with issues off', ['ERROR', 'boom', SERVER_ERROR], false]
  ])('sends no event for %s', async (_name, record, issues) => {
    const calls = await sentWithIssues([record], { issues })
    expect(calls.map(itemType)).toEqual(['log'])
  })

  test('sends each event in its own envelope and the logs in one', async () => {
    const calls = await sentWithIssues(
      [
        ['ERROR', 'one', SERVER_ERROR],
        ['ERROR', 'two', SERVER_ERROR],
        ['INFO', 'fine', {}],
        ['ERROR', 'three', SERVER_ERROR]
      ],
      { issues: true }
    )
    const events = eventEnvelopes(calls)
    expect(events.map(event => event.payload.message.formatted)).toEqual([
      'one',
      'two',
      'three'
    ])
    expect(new Set(events.map(event => event.payload.event_id)).size).toBe(3)
    const logCalls = calls.filter(call => itemType(call) === 'log')
    expect(logCalls).toHaveLength(1)
    expect(parseEnvelope(logCalls[0]?.body ?? '').items).toHaveLength(4)
  })

  test('close sends the waiting event and log, then drops later records', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createSentryTransport({ dsn: DSN, issues: true })
      transport.log('ERROR', 'boom', SERVER_ERROR)
      await transport.close()
      transport.log('ERROR', 'late', SERVER_ERROR)
      await transport.flush()

      expect(stub.calls.map(itemType).toSorted()).toEqual(['event', 'log'])
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a route that throws opens an issue; a 404 does not', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createSentryTransport({ dsn: DSN, issues: true })
      const app = new Elysia()
        .use(
          logixlysia({
            config: { transports: [transport], useTransportsOnly: true }
          })
        )
        .get('/broken', () => {
          throw new RangeError('out of range')
        })
      await app.handle(new Request('http://localhost/broken'))
      await app.handle(new Request('http://localhost/missing'))
      await transport.flush()

      const events = eventEnvelopes(stub.calls)
      expect(events).toHaveLength(1)
      const payload = events[0]?.payload
      expect(payload?.request).toEqual({
        method: 'GET',
        url: 'http://localhost/broken'
      })
      const [exception] = payload?.exception.values ?? []
      expect(exception?.type).toBe('RangeError')
      expect(exception?.value).toBe('out of range')
      expect(exception?.stacktrace?.frames.at(-1)).toMatchObject({
        filename: expect.stringContaining('sentry.test.ts'),
        in_app: true
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  // Written as each runtime prints them; Bun never leaves the name out of an
  // async frame.
  test.each<[string, string[], (string | undefined)[][]]>([
    [
      'V8',
      [
        'at boom (file:///app/server.mjs:1:43)',
        'at async named (file:///app/server.mjs:2:26)',
        'at async Object.async (file:///app/server.mjs:5:36)',
        'at async file:///app/server.mjs:6:40',
        'at async (/app/server.cjs:6:28)',
        'at handler (/app/my (old) dir/server.cjs:1:43)',
        'at async /app/my (old) dir/server.cjs:7:23',
        'at /app/my (old) dir/server.cjs:8:3'
      ],
      [
        ['boom', 'file:///app/server.mjs'],
        ['named', 'file:///app/server.mjs'],
        ['Object.async', 'file:///app/server.mjs'],
        [undefined, 'file:///app/server.mjs'],
        ['async', '/app/server.cjs'],
        ['handler', '/app/my (old) dir/server.cjs'],
        [undefined, '/app/my (old) dir/server.cjs'],
        [undefined, '/app/my (old) dir/server.cjs']
      ]
    ],
    [
      'Bun',
      [
        'at <anonymous> (/app/server.ts:1:47)',
        'at async named (/app/server.ts:2:32)',
        'at async <anonymous> (/app/server.ts:7:33)',
        'at async (/app/server.ts:6:28)',
        'at /app/my (old) dir/server.ts:8:3'
      ],
      [
        ['<anonymous>', '/app/server.ts'],
        ['named', '/app/server.ts'],
        ['<anonymous>', '/app/server.ts'],
        ['async', '/app/server.ts'],
        [undefined, '/app/my (old) dir/server.ts']
      ]
    ]
  ])(
    'reads the function and the file of each %s frame',
    async (_runtime, lines, expected) => {
      const stack = ['Error: x', ...lines.map(line => `    ${line}`)].join('\n')
      const frames = await framesOf('x', stack)
      expect(
        frames?.toReversed().map(frame => [frame.function, frame.filename])
      ).toEqual(expected)
    }
  )

  test('a stack line over 1024 characters gives no frame', async () => {
    const frames = await framesOf(
      'boom',
      [
        'Error: boom',
        `    at handler (/app/${'a'.repeat(1100)}.ts:1:2)`,
        '    at /app/src/index.ts:2:1'
      ].join('\n')
    )

    expect(frames).toEqual([INDEX_FRAME])
  })

  test('keeps the 50 innermost frames, oldest first', async () => {
    const lines = Array.from(
      { length: 60 },
      (_, index) => `    at f${index} (/app/src/f${index}.ts:${index + 1}:1)`
    )
    const frames = await framesOf('deep', ['Error: deep', ...lines].join('\n'))

    expect(frames).toHaveLength(50)
    expect(frames?.at(-1)?.function).toBe('f0')
    expect(frames?.[0]?.function).toBe('f49')
  })

  test('a long line that is not a frame is skipped without scanning it', async () => {
    const started = performance.now()
    const frames = await framesOf(
      'bad input',
      [
        'Error: bad input',
        `    at ${'x ('.repeat(87_382)}`,
        '    at /app/src/index.ts:2:1'
      ].join('\n')
    )

    expect(performance.now() - started).toBeLessThan(1000)
    expect(frames).toEqual([INDEX_FRAME])
  }, 1000)
})
