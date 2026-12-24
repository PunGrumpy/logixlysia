import { describe, expect, mock, test } from 'bun:test'
import { createHttpTransport } from '../../src/http'
import { createLokiTransport } from '../../src/loki'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
  LOKI_PASSWORD: undefined,
  LOKI_SERVICE_NAME: undefined,
  LOKI_TENANT_ID: undefined,
  LOKI_URL: undefined,
  LOKI_USERNAME: undefined,
  OTEL_SERVICE_NAME: undefined
}

const NANO_TIMESTAMP = /^\d+$/u

interface LokiPayload {
  streams: {
    stream: Record<string, string>
    values: [string, string][]
  }[]
}

const expectServiceName = async (
  environment: Record<string, string>,
  options: {
    labels?: Record<string, string>
    serviceName?: string
  },
  expected: string
): Promise<void> => {
  const restoreEnv = stubEnv({ ...CLEAR_ENV, ...environment })
  const stub = stubFetch()
  try {
    const transport = createLokiTransport({
      ...options,
      url: 'http://loki:3100'
    })
    transport.log('INFO', 'hi', { service: 'checkout' })
    await transport.flush()

    const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as LokiPayload
    expect(payload.streams[0]?.stream.service_name).toBe(expected)
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('logixlysia/loki', () => {
  test('throws without a URL', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createLokiTransport()).toThrow('LOKI_URL')
    } finally {
      restoreEnv()
    }
  })

  test('pushes level-grouped streams with JSON lines', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, LOKI_URL: 'http://loki:3100/' })
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        labels: { env: 'test' },
        maxBatchSize: 10,
        serviceName: 'my-api'
      })
      transport.log('INFO', 'first', { status: 200 })
      transport.log('INFO', 'second', { status: 201 })
      transport.log('ERROR', 'boom', { status: 500 })
      await transport.flush()

      const [call] = stub.calls
      expect(call?.url).toBe('http://loki:3100/loki/api/v1/push')

      const payload = JSON.parse(call?.body ?? '{}') as LokiPayload
      expect(payload.streams).toHaveLength(2)

      const infoStream = payload.streams.find(
        stream => stream.stream.level === 'INFO'
      )
      expect(infoStream?.stream).toEqual({
        env: 'test',
        level: 'INFO',
        service_name: 'my-api'
      })
      expect(infoStream?.values).toHaveLength(2)

      const [timestamp, line] = infoStream?.values[0] ?? ['', '']
      expect(timestamp).toMatch(NANO_TIMESTAMP)
      expect(JSON.parse(line)).toMatchObject({ message: 'first', status: 200 })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test("the record's service names the stream when the adapter has none", async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({ url: 'http://loki:3100' })
      transport.log('INFO', 'hi', { service: 'checkout' })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as LokiPayload
      expect(payload.streams[0]?.stream).toEqual({
        level: 'INFO',
        service_name: 'checkout'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('records of two services in one batch go to two streams', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        maxBatchSize: 10,
        url: 'http://loki:3100'
      })
      transport.log('INFO', 'first', { service: 'a' })
      transport.log('INFO', 'second', { service: 'b' })
      await transport.flush()

      expect(stub.calls).toHaveLength(1)
      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as LokiPayload
      expect(payload.streams).toHaveLength(2)
      expect(payload.streams.map(stream => stream.stream.service_name)).toEqual(
        ['a', 'b']
      )
      for (const stream of payload.streams) {
        expect(stream.values).toHaveLength(1)
      }
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('serviceName, labels.service_name and the environment still win over the record', async () => {
    await expectServiceName({}, { serviceName: 'api' }, 'api')
    await expectServiceName(
      {},
      { labels: { service_name: 'from-label' } },
      'from-label'
    )
    await expectServiceName(
      { LOKI_SERVICE_NAME: 'from-loki-env' },
      {},
      'from-loki-env'
    )
    await expectServiceName(
      { OTEL_SERVICE_NAME: 'from-otel-env' },
      {},
      'from-otel-env'
    )
  })

  test('records without a service share the default stream', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        maxBatchSize: 10,
        url: 'http://loki:3100'
      })
      transport.log('INFO', 'first')
      transport.log('INFO', 'second')
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as LokiPayload
      expect(payload.streams).toHaveLength(1)
      expect(payload.streams[0]?.stream).toEqual({
        level: 'INFO',
        service_name: 'logixlysia'
      })
      expect(payload.streams[0]?.values).toHaveLength(2)
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('labels.service_name names the service when serviceName is unset', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        labels: { service_name: 'checkout', team: 'core' },
        url: 'http://loki:3100'
      })
      transport.log('INFO', 'hi')
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as LokiPayload
      expect(payload.streams[0]?.stream).toEqual({
        level: 'INFO',
        service_name: 'checkout',
        team: 'core'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('labels.service_name wins over the environment', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, LOKI_SERVICE_NAME: 'from-env' })
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        labels: { service_name: 'checkout', team: 'core' },
        url: 'http://loki:3100'
      })
      transport.log('INFO', 'hi')
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as LokiPayload
      expect(payload.streams[0]?.stream.service_name).toBe('checkout')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('the serviceName option wins over labels.service_name', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        labels: { service_name: 'checkout', team: 'core' },
        serviceName: 'api',
        url: 'http://loki:3100'
      })
      transport.log('INFO', 'hi')
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as LokiPayload
      expect(payload.streams[0]?.stream.service_name).toBe('api')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('throws for an invalid URL', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createLokiTransport({ url: 'not a url' })).toThrow('Loki')
    } finally {
      restoreEnv()
    }
  })

  test('sends basic auth and tenant headers', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        password: 'secret',
        tenantId: 'team-a',
        url: 'https://logs.grafana.net',
        username: '12345'
      })
      transport.log('INFO', 'hi')
      await transport.flush()

      const [call] = stub.calls
      expect(call?.headers.authorization).toBe(
        `Basic ${Buffer.from('12345:secret').toString('base64')}`
      )
      expect(call?.headers['x-scope-orgid']).toBe('team-a')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a password without a username is sent as a bearer token', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        password: 'tok',
        url: 'http://loki:3100'
      })
      transport.log('INFO', 'hi')
      await transport.flush()

      expect(stub.calls[0]?.headers.authorization).toBe('Bearer tok')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('LOKI_PASSWORD alone is sent as a bearer token', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, LOKI_PASSWORD: 'tok' })
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({ url: 'http://loki:3100' })
      transport.log('INFO', 'hi')
      await transport.flush()

      expect(stub.calls[0]?.headers.authorization).toBe('Bearer tok')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a username and a password are sent as basic credentials', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        password: 'pass',
        url: 'http://loki:3100',
        username: 'user'
      })
      transport.log('INFO', 'hi')
      await transport.flush()

      expect(stub.calls[0]?.headers.authorization).toBe(
        `Basic ${Buffer.from('user:pass').toString('base64')}`
      )
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a username without a password sends no credentials', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({
        url: 'http://loki:3100',
        username: 'user'
      })
      transport.log('INFO', 'hi')
      await transport.flush()

      expect(stub.calls[0]?.headers.authorization).toBeUndefined()
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a URL that already ends in the push path is used as it is', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transports = []
      for (const url of [
        'https://logs.example.com/loki/api/v1/push',
        'https://logs.example.com/loki/api/v1/push/'
      ]) {
        const transport = createLokiTransport({ url })
        transport.log('INFO', 'hi')
        transports.push(transport)
      }
      await Promise.all(transports.map(transport => transport.flush()))

      expect(stub.calls.map(call => call.url)).toEqual([
        'https://logs.example.com/loki/api/v1/push',
        'https://logs.example.com/loki/api/v1/push'
      ])
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a base URL gets the push path appended', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({ url: 'http://loki:3100/' })
      transport.log('INFO', 'hi')
      await transport.flush()

      expect(stub.calls[0]?.url).toBe('http://loki:3100/loki/api/v1/push')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('meta cannot overwrite the log line message', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createLokiTransport({ url: 'http://loki:3100' })
      transport.log('INFO', 'real', { message: 'spoofed' })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as LokiPayload
      const [, line] = payload.streams[0]?.values[0] ?? ['', '']
      expect(JSON.parse(line)).toMatchObject({ message: 'real' })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('serializes BigInts and circular references instead of dropping the batch', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, LOKI_URL: 'http://loki:3100/' })
    const stub = stubFetch()
    try {
      const transport = createLokiTransport()
      const node: Record<string, unknown> = { name: 'n' }
      node.self = node
      transport.log('INFO', 'a', { id: 1n })
      transport.log('INFO', 'b', { ok: true })
      transport.log('INFO', 'c', { node })
      await transport.flush()

      expect(stub.calls).toHaveLength(1)
      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as LokiPayload
      const lines = (payload.streams[0]?.values ?? []).map(
        ([, line]) => JSON.parse(line) as Record<string, unknown>
      )
      expect(lines).toHaveLength(3)
      expect(lines[0]?.id).toBe('1')
      expect(lines[1]?.ok).toBe(true)
      expect(lines[2]?.node).toMatchObject({ self: '[Circular]' })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('fails the batch when Loki answers 260 because ingestion is blocked', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch([{ body: 'ingestion blocked', status: 260 }])
    const onDropped = mock((_info: unknown) => {})
    try {
      const transport = createLokiTransport({
        maxBatchSize: 10,
        onDropped,
        retries: 1,
        url: 'http://loki:3100'
      })
      transport.log('INFO', 'a')
      transport.log('INFO', 'b')

      await expect(transport.flush()).rejects.toThrow('HTTP 260')
      expect(stub.calls).toHaveLength(1)
      expect(onDropped.mock.calls).toEqual([
        [{ count: 2, reason: 'send-failed' }]
      ])
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a custom HTTP transport named Loki still treats 260 as success', async () => {
    const stub = stubFetch([{ body: 'ingestion blocked', status: 260 }])
    const onDropped = mock((_info: unknown) => {})
    try {
      const transport = createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'Loki',
        options: { maxBatchSize: 10, onDropped, retries: 1 },
        url: 'http://loki:3100/loki/api/v1/push'
      })
      transport.log('INFO', 'a')
      transport.log('INFO', 'b')

      await transport.flush()
      expect(stub.calls).toHaveLength(1)
      expect(onDropped.mock.calls).toEqual([])
    } finally {
      stub.restore()
    }
  })
})

const TOO_LONG =
  "max entry size '262144' bytes exceeded for stream '{level=\"INFO\", service_name=\"logixlysia\"}' while adding an entry with length '300000' bytes"
const TOO_NEW =
  'entry for stream \'{level="INFO"}\' has timestamp too new: 2027-01-01 00:00:00 +0000 UTC'

interface PushOutcome {
  dropped: unknown[]
  errors: string[]
  failure: string | undefined
  fetches: number
}

const pushAnswered = async (
  lines: number,
  answer: { body: string; status: number },
  environment: Record<string, string> = {}
): Promise<PushOutcome> => {
  const restoreEnv = stubEnv({
    ...CLEAR_ENV,
    LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS: undefined,
    ...environment
  })
  const stub = stubFetch([answer])
  const onDropped = mock((_info: unknown) => {})
  const onError = mock((_error: unknown) => {})
  try {
    const transport = createLokiTransport({
      maxBatchSize: 10,
      onDropped,
      onError,
      retries: 1,
      url: 'http://loki:3100'
    })
    for (let line = 0; line < lines; line += 1) {
      transport.log('INFO', `line ${line}`)
    }
    let failure: string | undefined
    try {
      await transport.flush()
    } catch (error) {
      failure = (error as Error).message
    }
    return {
      dropped: onDropped.mock.calls,
      errors: onError.mock.calls.map(([error]) => (error as Error).message),
      failure,
      fetches: stub.calls.length
    }
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('a 400 that lists the lines Loki dropped', () => {
  test('one listed line is reported as one rejected entry', async () => {
    const outcome = await pushAnswered(3, {
      body: `${TOO_LONG}\n`,
      status: 400
    })

    expect(outcome).toEqual({
      dropped: [[{ count: 1, reason: 'rejected' }]],
      errors: ['[logixlysia] Loki transport: backend rejected 1 of 3 entries'],
      failure: undefined,
      fetches: 1
    })
  })

  test('grouped messages are summed', async () => {
    const body =
      '2 errors like: entry for stream \'{level="INFO", service_name="api"}\' has timestamp too old: 2020-01-01 00:00:00 +0000 UTC, oldest acceptable timestamp is: 2026-12-04 00:00:00 +0000 UTC; 1 errors like: entry for stream \'{level="ERROR", service_name="api"}\' has timestamp too new: 2027-01-01 00:00:00 +0000 UTC'
    const outcome = await pushAnswered(5, { body, status: 400 })

    expect(outcome.dropped).toEqual([[{ count: 3, reason: 'rejected' }]])
    expect(outcome.failure).toBeUndefined()
  })

  test('a label value holding "; " does not split a message', async () => {
    const stream = '\'{env="a; b", level="INFO"}\''
    const body = `1 errors like: entry for stream ${stream} has timestamp too new: 2027-01-01 00:00:00 +0000 UTC; 1 errors like: max entry size '262144' bytes exceeded for stream ${stream} while adding an entry with length '300000' bytes`
    const outcome = await pushAnswered(3, { body, status: 400 })

    expect(outcome.dropped).toEqual([[{ count: 2, reason: 'rejected' }]])
    expect(outcome.failure).toBeUndefined()
  })

  test('the capitalised message of Loki 2.9 is counted too', async () => {
    const outcome = await pushAnswered(3, {
      body: `M${TOO_LONG.slice(1)}`,
      status: 400
    })

    expect(outcome.dropped).toEqual([[{ count: 1, reason: 'rejected' }]])
    expect(outcome.failure).toBeUndefined()
  })

  test('a count above the batch is bounded by the batch', async () => {
    const outcome = await pushAnswered(2, {
      body: `9 errors like: ${TOO_NEW}`,
      status: 400
    })

    expect(outcome.dropped).toEqual([[{ count: 2, reason: 'rejected' }]])
    expect(outcome.failure).toBeUndefined()
  })

  test("Loki's message reaches onError only when debugging asks for it", async () => {
    const outcome = await pushAnswered(
      3,
      { body: TOO_LONG, status: 400 },
      { LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS: '1' }
    )

    expect(outcome.errors).toEqual([
      `[logixlysia] Loki transport: backend rejected 1 of 3 entries — ${TOO_LONG.slice(0, 200)}`
    ])
  })

  test.each([
    [
      'a label error',
      "error parsing labels '{level=}' with error: 1:8: parse error"
    ],
    [
      'one unknown part',
      `1 errors like: ${TOO_NEW}; 1 errors like: error parsing labels '{x=}' with error: bad`
    ]
  ])('a body with %s still fails the batch', async (_name, body) => {
    const outcome = await pushAnswered(2, { body, status: 400 })

    expect(outcome.failure).toContain('HTTP 400')
    expect(outcome.dropped).toEqual([[{ count: 2, reason: 'send-failed' }]])
  })

  test.each([
    [500, 'HTTP 500'],
    [260, 'HTTP 260']
  ])('the same body with status %d fails the batch', async (status, detail) => {
    const outcome = await pushAnswered(2, { body: TOO_LONG, status })

    expect(outcome.failure).toBe(`[logixlysia] Loki transport: ${detail}`)
    expect(outcome.dropped).toEqual([[{ count: 2, reason: 'send-failed' }]])
  })

  test('a custom HTTP transport named Loki still fails on a 400', async () => {
    const stub = stubFetch([{ body: TOO_LONG, status: 400 }])
    try {
      const transport = createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'Loki',
        options: { maxBatchSize: 10, retries: 1 },
        url: 'http://loki:3100/loki/api/v1/push'
      })
      transport.log('INFO', 'a')

      await expect(transport.flush()).rejects.toThrow('HTTP 400')
    } finally {
      stub.restore()
    }
  })
})

const creationError = (labels: Record<string, string>): string => {
  try {
    createLokiTransport({ labels, url: 'http://loki.test' })
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected createLokiTransport to throw')
}

describe('labels checked at creation', () => {
  test.each([
    'app-name',
    'k8s.namespace',
    '1st',
    '__internal',
    '',
    'with space',
    'région',
    'a:b'
  ])('rejects the label name %p', name => {
    const message = creationError({ [name]: 'x' })
    expect(message).toContain('invalid label name')
    expect(message).toContain(`'${name}'`)
    expect(message).toContain('[a-zA-Z_][a-zA-Z0-9_]*')
  })

  test.each(['env', '_team', 'A1_b', 'service_name', 'level'])(
    'accepts the label name %p',
    name => {
      expect(() =>
        createLokiTransport({
          labels: { [name]: 'x' },
          url: 'http://loki.test'
        })
      ).not.toThrow()
    }
  )

  test('rejects a label value that is not a string', () => {
    const message = creationError({ env: 3 } as unknown as Record<
      string,
      string
    >)
    expect(message).toContain("'env'")
    expect(message).toContain('must have a string value')
  })
})
