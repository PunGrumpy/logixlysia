import { describe, expect, mock, test } from 'bun:test'
import { createHyperDXTransport } from '../../src/hyperdx'
import type { HyperDXTransportOptions } from '../../src/hyperdx'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
  HYPERDX_API_KEY: undefined,
  HYPERDX_OTLP_ENDPOINT: undefined,
  HYPERDX_SERVICE_NAME: undefined,
  OTEL_SERVICE_NAME: undefined
}

interface OtlpAttribute {
  key: string
  value: Record<string, unknown>
}

interface OtlpPayload {
  resourceLogs: {
    resource: { attributes: OtlpAttribute[] }
    scopeLogs: {
      logRecords: {
        attributes: OtlpAttribute[]
        body: { stringValue: string }
        severityNumber: number
        severityText: string
        timeUnixNano: string
      }[]
    }[]
  }[]
}

const sentUrl = async (env: Record<string, string>, endpoint?: string) => {
  const restoreEnv = stubEnv({ ...CLEAR_ENV, ...env })
  const stub = stubFetch()
  try {
    const transport = createHyperDXTransport({
      apiKey: 'hdx-key',
      ...(endpoint && { endpoint })
    })
    transport.log('INFO', 'hi')
    await transport.flush()
    return stub.calls[0]?.url
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const ACCESS_META = {
  durationMs: 12.5,
  request: { method: 'GET', url: 'https://api.example.com/users/42' },
  status: 200
}

const sentRecord = async (options: HyperDXTransportOptions = {}) => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch()
  try {
    const transport = createHyperDXTransport({ apiKey: 'hdx-key', ...options })
    transport.log('INFO', 'hi', ACCESS_META, { time: new Date(0) })
    await transport.flush()
    const body = stub.calls[0]?.body ?? '{}'
    const payload = JSON.parse(body) as OtlpPayload
    const keys = (
      payload.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]?.attributes ?? []
    ).map(attribute => attribute.key)
    return { body, keys }
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('logixlysia/hyperdx', () => {
  test('throws without an API key', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createHyperDXTransport()).toThrow('HYPERDX_API_KEY')
    } finally {
      restoreEnv()
    }
  })

  test('reports the records a partial success rejected', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, HYPERDX_API_KEY: 'hdx-key' })
    const stub = stubFetch([
      {
        body: '{"partialSuccess":{"rejectedLogRecords":2,"errorMessage":"attribute too long"}}',
        status: 200
      }
    ])
    const onDropped = mock((_info: unknown) => {})
    const onError = mock((_error: unknown) => {})
    try {
      const transport = createHyperDXTransport({ onDropped, onError })
      for (const message of ['a', 'b', 'c']) {
        transport.log('INFO', message)
      }
      await transport.flush()

      expect(onDropped.mock.calls).toEqual([[{ count: 2, reason: 'rejected' }]])
      const [error] = onError.mock.calls[0] ?? []
      expect((error as Error).message).toEndWith(
        'backend rejected 2 of 3 entries — attribute too long'
      )
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sends OTLP logs to the default endpoint', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, HYPERDX_API_KEY: 'hdx-key' })
    const stub = stubFetch()
    try {
      const transport = createHyperDXTransport({ serviceName: 'my-api' })
      transport.log('WARNING', 'careful', {
        durationMs: 12.5,
        request: { method: 'GET', url: 'http://localhost/x' }
      })
      await transport.flush()

      const [call] = stub.calls
      expect(call?.url).toBe('https://in-otel.hyperdx.io/v1/logs')
      expect(call?.headers.authorization).toBe('hdx-key')

      const payload = JSON.parse(call?.body ?? '{}') as OtlpPayload
      const record = payload.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]
      expect(record?.body.stringValue).toBe('careful')
      expect(record?.severityNumber).toBe(13)
      expect(record?.severityText).toBe('WARNING')

      const serviceName = payload.resourceLogs[0]?.resource.attributes.find(
        attribute => attribute.key === 'service.name'
      )
      expect(serviceName?.value.stringValue).toBe('my-api')

      const method = record?.attributes.find(
        attribute => attribute.key === 'request.method'
      )
      expect(method?.value.stringValue).toBe('GET')
      const duration = record?.attributes.find(
        attribute => attribute.key === 'durationMs'
      )
      expect(duration?.value.doubleValue).toBe(12.5)
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('serviceName wins over service.name in resourceAttributes', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createHyperDXTransport({
        apiKey: 'hdx-key',
        resourceAttributes: { 'service.name': 'x', team: 'core' },
        serviceName: 'api'
      })
      transport.log('INFO', 'hi')
      await transport.flush()
      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as OtlpPayload
      const attributes = payload.resourceLogs[0]?.resource.attributes ?? []
      expect(
        attributes.filter(attribute => attribute.key === 'service.name')
      ).toEqual([{ key: 'service.name', value: { stringValue: 'api' } }])
      expect(attributes).toContainEqual({
        key: 'team',
        value: { stringValue: 'core' }
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('service.name in resourceAttributes wins over the environment', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      HYPERDX_SERVICE_NAME: 'from-env'
    })
    const stub = stubFetch()
    try {
      const transport = createHyperDXTransport({
        apiKey: 'hdx-key',
        resourceAttributes: { 'service.name': 'from-option' }
      })
      transport.log('INFO', 'hi')
      await transport.flush()
      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as OtlpPayload
      const attributes = payload.resourceLogs[0]?.resource.attributes ?? []
      expect(
        attributes.filter(attribute => attribute.key === 'service.name')
      ).toEqual([
        { key: 'service.name', value: { stringValue: 'from-option' } }
      ])
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('throws for an invalid endpoint', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() =>
        createHyperDXTransport({ apiKey: 'hdx-key', endpoint: 'not a url' })
      ).toThrow('HyperDX')
    } finally {
      restoreEnv()
    }
  })

  test('appends /v1/logs to a self-hosted endpoint', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createHyperDXTransport({
        apiKey: 'hdx-key',
        endpoint: 'http://collector:4318/'
      })
      transport.log('INFO', 'hi')
      await transport.flush()
      expect(stub.calls[0]?.url).toBe('http://collector:4318/v1/logs')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test.each([
    'http://collector:4318/v1/logs',
    'http://collector:4318/v1/logs/'
  ])('accepts a full logs URL as endpoint: %s', async endpoint => {
    expect(await sentUrl({}, endpoint)).toBe('http://collector:4318/v1/logs')
  })

  test('accepts a full logs URL in HYPERDX_OTLP_ENDPOINT', async () => {
    expect(
      await sentUrl({ HYPERDX_OTLP_ENDPOINT: 'http://collector:4318/v1/logs' })
    ).toBe('http://collector:4318/v1/logs')
  })

  test('semanticConventions adds the convention attributes', async () => {
    const { keys } = await sentRecord({ semanticConventions: true })

    expect(keys).toEqual(
      expect.arrayContaining([
        'http.request.method',
        'url.path',
        'http.response.status_code'
      ])
    )
  })

  test('the body is unchanged without semanticConventions', async () => {
    const omitted = await sentRecord()
    const off = await sentRecord({ semanticConventions: false })

    expect(omitted.body).toBe(off.body)
    expect(omitted.keys).not.toContain('http.request.method')
  })

  test('rejects a non-boolean semanticConventions', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() =>
        createHyperDXTransport({
          apiKey: 'hdx-key',
          semanticConventions: 1
        } as never)
      ).toThrow(
        '[logixlysia] HyperDX transport: semanticConventions must be true or false, got number'
      )
    } finally {
      restoreEnv()
    }
  })
})
