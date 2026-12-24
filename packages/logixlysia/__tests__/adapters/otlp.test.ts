import { describe, expect, mock, spyOn, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { LogLevel } from '../../src/interfaces'
import { createOtlpTransport } from '../../src/otlp'
import type { OtlpTransportOptions } from '../../src/otlp'
import { staticRoute } from '../_helpers/elysia'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
  OTEL_EXPORTER_OTLP_COMPRESSION: undefined,
  OTEL_EXPORTER_OTLP_ENDPOINT: undefined,
  OTEL_EXPORTER_OTLP_HEADERS: undefined,
  OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: undefined,
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: undefined,
  OTEL_EXPORTER_OTLP_LOGS_HEADERS: undefined,
  OTEL_RESOURCE_ATTRIBUTES: undefined,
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
        flags?: number
        severityNumber: number
        severityText: string
        spanId?: string
        traceId?: string
      }[]
    }[]
  }[]
}

const sentResource = async (
  env: Record<string, string> = {},
  options: OtlpTransportOptions = {}
) => {
  const restoreEnv = stubEnv({ ...CLEAR_ENV, ...env })
  const stub = stubFetch()
  try {
    const transport = createOtlpTransport({
      endpoint: 'http://collector:4318',
      ...options
    })
    transport.log('INFO', 'hi')
    await transport.flush()
    const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as OtlpPayload
    return payload.resourceLogs[0]?.resource.attributes ?? []
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const sentUrl = async (
  env: Record<string, string>,
  options: OtlpTransportOptions = {}
) => {
  const restoreEnv = stubEnv({ ...CLEAR_ENV, ...env })
  const stub = stubFetch()
  try {
    const transport = createOtlpTransport(options)
    transport.log('INFO', 'hi')
    await transport.flush()
    return stub.calls[0]?.url
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const stringAttribute = (key: string, stringValue: string) => ({
  key,
  value: { stringValue }
})

describe('logixlysia/otlp', () => {
  test('throws without an endpoint', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createOtlpTransport()).toThrow('OTEL_EXPORTER_OTLP_ENDPOINT')
    } finally {
      restoreEnv()
    }
  })

  test('gives each level its number in the OpenTelemetry log model', async () => {
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport({ endpoint: 'http://collector' })
      for (const level of ['DEBUG', 'INFO', 'WARNING', 'ERROR'] as const) {
        transport.log(level, level)
      }
      await transport.flush()
      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as OtlpPayload
      const records = payload.resourceLogs[0]?.scopeLogs[0]?.logRecords
      expect(records?.map(record => record.severityNumber)).toEqual([
        5, 9, 13, 17
      ])
    } finally {
      stub.restore()
    }
  })

  test('sends OTLP logs and parses headers from the environment', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318/',
      OTEL_EXPORTER_OTLP_HEADERS: 'x-api-key=abc, x-team=core',
      OTEL_SERVICE_NAME: 'env-service'
    })
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport()
      transport.log('ERROR', 'boom', { status: 500 })
      await transport.flush()

      const [call] = stub.calls
      expect(call?.url).toBe('http://collector:4318/v1/logs')
      expect(call?.headers['x-api-key']).toBe('abc')
      expect(call?.headers['x-team']).toBe('core')

      const payload = JSON.parse(call?.body ?? '{}') as OtlpPayload
      const record = payload.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]
      expect(record?.body.stringValue).toBe('boom')
      expect(record?.severityNumber).toBe(17)

      const serviceName = payload.resourceLogs[0]?.resource.attributes.find(
        attribute => attribute.key === 'service.name'
      )
      expect(serviceName?.value.stringValue).toBe('env-service')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test.each([
    ['http://collector:4318', 'http://collector:4318/v1/logs'],
    ['http://collector:4318/v1/logs', 'http://collector:4318/v1/logs'],
    ['http://collector:4318/v1/logs/', 'http://collector:4318/v1/logs'],
    ['http://collector:4318/otlp', 'http://collector:4318/otlp/v1/logs']
  ])('endpoint %s sends to %s', async (endpoint, expected) => {
    expect(await sentUrl({}, { endpoint })).toBe(expected)
  })

  test('accepts a full logs URL in OTEL_EXPORTER_OTLP_ENDPOINT', async () => {
    expect(
      await sentUrl({
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318/v1/logs'
      })
    ).toBe('http://collector:4318/v1/logs')
  })

  test('puts OTEL_RESOURCE_ATTRIBUTES on the resource', async () => {
    const attributes = await sentResource({
      OTEL_RESOURCE_ATTRIBUTES:
        'deployment.environment=prod,service.version=1.4.2'
    })
    expect(attributes).toContainEqual(
      stringAttribute('deployment.environment', 'prod')
    )
    expect(attributes).toContainEqual(
      stringAttribute('service.version', '1.4.2')
    )
  })

  test('decodes percent-encoded values', async () => {
    const attributes = await sentResource({
      OTEL_RESOURCE_ATTRIBUTES: 'team=core%2Cplatform'
    })
    expect(attributes).toContainEqual(stringAttribute('team', 'core,platform'))
  })

  test('decodes percent-encoded keys', async () => {
    const attributes = await sentResource({
      OTEL_RESOURCE_ATTRIBUTES: 'service%2Ename=api,deployment%2Cregion=eu'
    })
    expect(attributes).toContainEqual(stringAttribute('service.name', 'api'))
    expect(attributes).toContainEqual(
      stringAttribute('deployment,region', 'eu')
    )
  })

  test('the resourceAttributes option wins over the variable', async () => {
    const key = 'deployment.environment'
    const env = { OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment=prod' }
    const baseline = await sentResource(env)
    expect(baseline).toContainEqual(stringAttribute(key, 'prod'))
    const attributes = await sentResource(env, {
      resourceAttributes: { [key]: 'staging' }
    })
    expect(attributes.filter(item => item.key === key)).toEqual([
      stringAttribute(key, 'staging')
    ])
  })

  test('service.name precedence', async () => {
    const env = { OTEL_RESOURCE_ATTRIBUTES: 'service.name=from-attributes' }
    const named = { ...env, OTEL_SERVICE_NAME: 'from-service-name' }
    expect(await sentResource(env)).toEqual([
      stringAttribute('service.name', 'from-attributes')
    ])
    expect(await sentResource(named)).toEqual([
      stringAttribute('service.name', 'from-service-name')
    ])
    expect(await sentResource(named, { serviceName: 'from-option' })).toEqual([
      stringAttribute('service.name', 'from-option')
    ])
  })

  test('serviceName wins over service.name in resourceAttributes', async () => {
    expect(
      await sentResource(
        {},
        { resourceAttributes: { 'service.name': 'x' }, serviceName: 'api' }
      )
    ).toEqual([stringAttribute('service.name', 'api')])
  })

  test('service.name in resourceAttributes wins over the environment', async () => {
    expect(
      await sentResource(
        {
          OTEL_RESOURCE_ATTRIBUTES: 'service.name=from-attributes',
          OTEL_SERVICE_NAME: 'from-env'
        },
        { resourceAttributes: { 'service.name': 'from-option' } }
      )
    ).toEqual([stringAttribute('service.name', 'from-option')])
  })

  test('the resource is unchanged without the variable', async () => {
    expect(await sentResource()).toEqual([
      stringAttribute('service.name', 'logixlysia')
    ])
  })

  test('reports the records a partial success rejected', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch([
      {
        body: '{"partialSuccess":{"rejectedLogRecords":"2","errorMessage":"attribute too long"}}',
        status: 200
      }
    ])
    const onDropped = mock((_info: unknown) => {})
    const onError = mock((_error: unknown) => {})
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318',
        onDropped,
        onError
      })
      for (const message of ['a', 'b', 'c']) {
        transport.log('INFO', message)
      }
      await transport.flush()

      expect(stub.calls).toHaveLength(1)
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

  test('reports nothing for an empty partial success', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch([
      {
        body: '{"partialSuccess":{"rejectedLogRecords":"0","errorMessage":"some attributes were dropped"}}',
        status: 200
      }
    ])
    const onDropped = mock((_info: unknown) => {})
    const onError = mock((_error: unknown) => {})
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318',
        onDropped,
        onError
      })
      transport.log('INFO', 'a')
      await transport.flush()

      expect(onDropped).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test.each(['true', '[2]', '2.5', '"two"'])(
    'reports nothing when rejectedLogRecords is %s',
    async value => {
      const restoreEnv = stubEnv(CLEAR_ENV)
      const stub = stubFetch([
        {
          body: `{"partialSuccess":{"rejectedLogRecords":${value}}}`,
          status: 200
        }
      ])
      const onDropped = mock((_info: unknown) => {})
      const onError = mock((_error: unknown) => {})
      try {
        const transport = createOtlpTransport({
          endpoint: 'http://collector:4318',
          onDropped,
          onError
        })
        transport.log('INFO', 'a')
        await transport.flush()

        expect(onDropped).not.toHaveBeenCalled()
        expect(onError).not.toHaveBeenCalled()
      } finally {
        stub.restore()
        restoreEnv()
      }
    }
  )

  test('sends a whole number past the safe-integer range as doubleValue', async () => {
    // The collector parses intValue as an int64 string, so "1e+21" or a
    // value past 2^63 fails the whole request.
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318'
      })
      transport.log('INFO', 'hi', { big: 1e21, count: 42, huge: 2 ** 64 })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as OtlpPayload
      const attributes =
        payload.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]?.attributes
      const valueOf = (key: string) =>
        attributes?.find(attribute => attribute.key === key)?.value
      expect(valueOf('count')).toEqual({ intValue: '42' })
      expect(valueOf('big')).toEqual({ doubleValue: 1e21 })
      expect(valueOf('huge')).toEqual({ doubleValue: 2 ** 64 })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sets traceId and spanId from context.trace_id and context.span_id', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318'
      })
      transport.log('INFO', 'hi', {
        context: {
          span_id: '00f067aa0ba902b7',
          trace_flags: '01',
          trace_id: '4BF92F3577B34DA6A3CE929D0E0E4736'
        }
      })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as OtlpPayload
      const record = payload.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]
      expect(record?.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
      expect(record?.spanId).toBe('00f067aa0ba902b7')
      expect(record?.flags).toBe(1)
      expect(
        record?.attributes.some(
          attribute => attribute.key === 'context.trace_id'
        )
      ).toBe(true)
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sets no spanId from context.parent_span_id', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318'
      })
      transport.log('INFO', 'hi', {
        context: {
          parent_span_id: 'b7ad6b7169203331',
          trace_flags: '01',
          trace_id: '0af7651916cd43dd8448eb211c80319c'
        }
      })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as OtlpPayload
      const record = payload.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]
      expect(record?.traceId).toBe('0af7651916cd43dd8448eb211c80319c')
      expect(record?.flags).toBe(1)
      expect(record && 'spanId' in record).toBe(false)
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('leaves traceId unset for an invalid or all-zero id', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318'
      })
      transport.log('INFO', 'zero', {
        context: { trace_flags: '01', trace_id: '0'.repeat(32) }
      })
      transport.log('INFO', 'junk', {
        context: { trace_flags: '01', trace_id: 'not-hex' }
      })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as OtlpPayload
      const records = payload.resourceLogs[0]?.scopeLogs[0]?.logRecords ?? []
      expect(records).toHaveLength(2)
      for (const record of records) {
        expect('traceId' in record).toBe(false)
        expect('flags' in record).toBe(false)
        expect(
          record.attributes.some(
            attribute => attribute.key === 'context.trace_id'
          )
        ).toBe(true)
      }
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('throws for an invalid endpoint', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createOtlpTransport({ endpoint: 'not a url' })).toThrow(
        'OTLP'
      )
    } finally {
      restoreEnv()
    }
  })

  test('option headers override environment headers', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      OTEL_EXPORTER_OTLP_HEADERS: 'x-api-key=env-value'
    })
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318',
        headers: { 'x-api-key': 'option-value' }
      })
      transport.log('INFO', 'hi')
      await transport.flush()
      expect(stub.calls[0]?.headers['x-api-key']).toBe('option-value')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('an option header replaces an environment header spelled in another case', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=env-value'
    })
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318',
        headers: { authorization: 'option-value' }
      })
      transport.log('INFO', 'hi')
      await transport.flush()
      expect(stub.calls[0]?.headers.authorization).toBe('option-value')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a content-type option replaces the default', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318',
        headers: { 'content-type': 'application/json; charset=utf-8' }
      })
      transport.log('INFO', 'hi')
      await transport.flush()
      expect(stub.calls[0]?.headers['content-type']).toBe(
        'application/json; charset=utf-8'
      )
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('headers with different names are all sent', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      OTEL_EXPORTER_OTLP_HEADERS: 'x-team=core'
    })
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport({
        endpoint: 'http://collector:4318',
        headers: { 'x-api-key': 'k' }
      })
      transport.log('INFO', 'hi')
      await transport.flush()
      const [call] = stub.calls
      expect(call?.headers['x-team']).toBe('core')
      expect(call?.headers['x-api-key']).toBe('k')
      expect(call?.headers['content-type']).toBe('application/json')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('prefers signal-specific endpoint (as-is) and headers', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://generic:4318',
      OTEL_EXPORTER_OTLP_HEADERS: 'x-api-key=generic',
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'http://logs:4318/custom/logs',
      OTEL_EXPORTER_OTLP_LOGS_HEADERS: 'x-api-key=logs%2Fkey'
    })
    const stub = stubFetch()
    try {
      const transport = createOtlpTransport()
      transport.log('INFO', 'hi')
      await transport.flush()

      const [call] = stub.calls
      expect(call?.url).toBe('http://logs:4318/custom/logs')
      expect(call?.headers['x-api-key']).toBe('logs/key')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })
})

const ACCESS_META = {
  request: { method: 'GET', url: 'https://api.example.com/users/42' },
  status: 200,
  durationMs: 12.5,
  context: {
    ai: {
      model: 'm1',
      provider: 'p1',
      inputTokens: 10,
      outputTokens: 5,
      finishReason: 'stop'
    }
  }
}

const sentRecord = async (
  meta: Record<string, unknown>,
  options: OtlpTransportOptions = {},
  level: LogLevel = 'INFO',
  message = 'hi'
) => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch()
  try {
    const transport = createOtlpTransport({
      endpoint: 'http://collector:4318',
      ...options
    })
    transport.log(level, message, meta, { time: new Date(0) })
    await transport.flush()
    const body = stub.calls[0]?.body ?? '{}'
    const payload = JSON.parse(body) as OtlpPayload
    const attributes =
      payload.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]?.attributes ?? []
    return { attributes, body }
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const keysOf = (attributes: OtlpAttribute[]) =>
  attributes.map(attribute => attribute.key)

const valueOf = (attributes: OtlpAttribute[], key: string) =>
  attributes.find(attribute => attribute.key === key)?.value

const sentThroughPlugin = async (logQueryParams: boolean) => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch()
  try {
    const transport = createOtlpTransport({
      endpoint: 'http://collector:4318',
      semanticConventions: true
    })
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            autoRedact: true,
            logQueryParams,
            transports: [transport],
            useTransportsOnly: true
          }
        })
      )
      .get('/ok', () => 'ok')
    await app.handle(
      new Request('http://localhost/ok?token=sk_live_abc&q=hello')
    )
    await transport.flush()
    const body = stub.calls[0]?.body ?? '{}'
    const payload = JSON.parse(body) as OtlpPayload
    const attributes =
      payload.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]?.attributes ?? []
    return { attributes, body }
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('semanticConventions', () => {
  test('off by default: the body is the same as with the option false', async () => {
    const omitted = await sentRecord(ACCESS_META)
    const off = await sentRecord(ACCESS_META, { semanticConventions: false })

    expect(omitted.body).toBe(off.body)
    expect(keysOf(omitted.attributes)).toEqual([
      'request.method',
      'request.url',
      'status',
      'durationMs',
      'context.ai.model',
      'context.ai.provider',
      'context.ai.inputTokens',
      'context.ai.outputTokens',
      'context.ai.finishReason'
    ])
  })

  test('adds the HTTP and URL attributes to an access line', async () => {
    const { attributes } = await sentRecord(
      {
        durationMs: 12.5,
        request: { method: 'GET', url: 'https://api.example.com/users/42' },
        status: 200
      },
      { semanticConventions: true }
    )

    expect(valueOf(attributes, 'http.request.method')).toEqual({
      stringValue: 'GET'
    })
    expect(valueOf(attributes, 'url.path')).toEqual({
      stringValue: '/users/42'
    })
    expect(valueOf(attributes, 'url.scheme')).toEqual({ stringValue: 'https' })
    expect(valueOf(attributes, 'http.response.status_code')).toEqual({
      intValue: '200'
    })
    expect(keysOf(attributes)).not.toContain('url.query')
    expect(keysOf(attributes)).not.toContain('http.route')
    expect(valueOf(attributes, 'request.method')).toEqual({
      stringValue: 'GET'
    })
    expect(valueOf(attributes, 'request.url')).toEqual({
      stringValue: 'https://api.example.com/users/42'
    })
    expect(valueOf(attributes, 'status')).toEqual({ intValue: '200' })
  })

  test('adds http.route from the matched route', async () => {
    const { attributes } = await sentRecord(
      {
        request: {
          method: 'GET',
          route: '/users/:id',
          url: 'http://localhost/users/42'
        },
        status: 200
      },
      { semanticConventions: true }
    )

    expect(valueOf(attributes, 'http.route')).toEqual({
      stringValue: '/users/:id'
    })
    expect(valueOf(attributes, 'request.route')).toEqual({
      stringValue: '/users/:id'
    })
  })

  test('adds url.query from the logged URL', async () => {
    const { attributes } = await sentRecord(
      {
        request: {
          method: 'GET',
          url: 'http://localhost/search?q=shoes&token=redacted'
        }
      },
      { semanticConventions: true }
    )

    expect(valueOf(attributes, 'url.query')).toEqual({
      stringValue: 'q=shoes&token=redacted'
    })
    expect(valueOf(attributes, 'url.path')).toEqual({ stringValue: '/search' })
  })

  test('url.query holds only what request.url already sends', async () => {
    const withQuery = await sentThroughPlugin(true)
    const query = valueOf(withQuery.attributes, 'url.query')?.stringValue

    expect(query).toContain('token=redacted')
    expect(query).toContain('q=hello')
    expect(withQuery.body).not.toContain('sk_live_abc')
    expect(valueOf(withQuery.attributes, 'http.route')?.stringValue).toBe(
      staticRoute('/ok').route
    )

    const withoutQuery = await sentThroughPlugin(false)

    expect(keysOf(withoutQuery.attributes)).toContain('url.path')
    expect(keysOf(withoutQuery.attributes)).not.toContain('url.query')
  })

  test('does not overwrite a key the record already has', async () => {
    const { attributes } = await sentRecord(
      {
        http: { request: { method: 'CUSTOM' } },
        request: { method: 'GET', url: 'http://x/a' },
        url: { path: '/mine' }
      },
      { semanticConventions: true }
    )

    const named = (key: string) =>
      attributes.filter(attribute => attribute.key === key)
    expect(named('http.request.method')).toEqual([
      { key: 'http.request.method', value: { stringValue: 'CUSTOM' } }
    ])
    expect(named('url.path')).toEqual([
      { key: 'url.path', value: { stringValue: '/mine' } }
    ])
    expect(valueOf(attributes, 'url.scheme')).toEqual({ stringValue: 'http' })
  })

  test.each(['JOB', 'WS'])(
    'a %s record gets no HTTP or URL attributes',
    async method => {
      const { attributes } = await sentRecord(
        {
          error: { message: 'kaboom', name: 'Error' },
          request: { method, url: 'http://logixlysia.local/nightly-sync' },
          status: 500
        },
        { semanticConventions: true },
        'ERROR',
        'kaboom'
      )

      const keys = keysOf(attributes)
      expect(keys).not.toContain('http.request.method')
      expect(keys).not.toContain('url.path')
      expect(keys).not.toContain('url.scheme')
      expect(keys).not.toContain('http.response.status_code')
      expect(valueOf(attributes, 'request.method')).toEqual({
        stringValue: method
      })
      expect(valueOf(attributes, 'exception.type')).toEqual({
        stringValue: 'Error'
      })
    }
  )

  test('adds the exception attributes to an error line', async () => {
    const stack = 'TypeError: kaboom\n    at x'
    const { attributes } = await sentRecord(
      {
        error: { message: 'kaboom', name: 'TypeError', stack },
        request: { method: 'POST', url: 'http://localhost/orders' },
        status: 500
      },
      { semanticConventions: true },
      'ERROR',
      'kaboom'
    )

    expect(valueOf(attributes, 'exception.type')).toEqual({
      stringValue: 'TypeError'
    })
    expect(valueOf(attributes, 'exception.message')).toEqual({
      stringValue: 'kaboom'
    })
    expect(valueOf(attributes, 'exception.stacktrace')).toEqual({
      stringValue: stack
    })
    expect(valueOf(attributes, 'http.response.status_code')).toEqual({
      intValue: '500'
    })
    expect(keysOf(attributes)).toEqual(
      expect.arrayContaining(['error.message', 'error.name', 'error.stack'])
    )
  })

  test('adds the gen_ai attributes to a line with AI usage', async () => {
    const { attributes } = await sentRecord(
      {
        context: {
          ai: {
            finishReason: 'stop',
            inputTokens: 1200,
            model: 'claude-sonnet',
            outputTokens: 400,
            provider: 'anthropic.messages'
          }
        }
      },
      { semanticConventions: true }
    )

    expect(valueOf(attributes, 'gen_ai.request.model')).toEqual({
      stringValue: 'claude-sonnet'
    })
    expect(valueOf(attributes, 'gen_ai.provider.name')).toEqual({
      stringValue: 'anthropic.messages'
    })
    expect(valueOf(attributes, 'gen_ai.usage.input_tokens')).toEqual({
      intValue: '1200'
    })
    expect(valueOf(attributes, 'gen_ai.usage.output_tokens')).toEqual({
      intValue: '400'
    })
    expect(valueOf(attributes, 'gen_ai.response.finish_reasons')).toEqual({
      arrayValue: { values: [{ stringValue: 'stop' }] }
    })
  })

  test('adds user.id from context.userId', async () => {
    const named = await sentRecord(
      { context: { userId: 'user-42' } },
      { semanticConventions: true }
    )
    const numeric = await sentRecord(
      { context: { userId: 42 } },
      { semanticConventions: true }
    )

    expect(valueOf(named.attributes, 'user.id')).toEqual({
      stringValue: 'user-42'
    })
    expect(valueOf(named.attributes, 'context.userId')).toEqual({
      stringValue: 'user-42'
    })
    expect(valueOf(numeric.attributes, 'user.id')).toEqual({
      stringValue: '42'
    })
  })

  test('a masked user id adds no user.id', async () => {
    const { attributes } = await sentRecord(
      { context: { userId: '[REDACTED]' } },
      { semanticConventions: true }
    )

    expect(keysOf(attributes)).not.toContain('user.id')
  })

  test('leaves user.id out when semanticConventions is off', async () => {
    const { attributes } = await sentRecord(
      { context: { userId: 'user-42' } },
      { semanticConventions: false }
    )

    expect(keysOf(attributes)).not.toContain('user.id')
  })

  test('skips a source that has the wrong type', async () => {
    const { attributes } = await sentRecord(
      {
        context: { ai: { inputTokens: 12.5 } },
        request: { method: 'GET', url: 'not a url' },
        status: '200'
      },
      { semanticConventions: true }
    )

    const keys = keysOf(attributes)
    for (const key of [
      'http.response.status_code',
      'url.path',
      'url.scheme',
      'url.query',
      'gen_ai.usage.input_tokens'
    ]) {
      expect(keys).not.toContain(key)
    }
    expect(valueOf(attributes, 'http.request.method')).toEqual({
      stringValue: 'GET'
    })
  })

  test('a line with none of the source keys gets no new attribute', async () => {
    const { attributes } = await sentRecord(
      { user: 'a' },
      { semanticConventions: true }
    )

    expect(keysOf(attributes)).toEqual(['user'])
  })

  test('rejects a value that is not a boolean', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() =>
        createOtlpTransport({
          endpoint: 'http://collector:4318',
          semanticConventions: 'yes'
        } as never)
      ).toThrow(
        '[logixlysia] OTLP transport: semanticConventions must be true or false, got string'
      )
      expect(() =>
        createOtlpTransport({
          endpoint: 'http://collector:4318',
          semanticConventions: null
        } as never)
      ).toThrow(
        '[logixlysia] OTLP transport: semanticConventions must be true or false, got null'
      )
    } finally {
      restoreEnv()
    }
  })
})

const gunzip = (bytes: Uint8Array) =>
  new Response(
    new Blob([new Uint8Array(bytes)])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'))
  ).text()

const FIXED_TIME = new Date('2026-01-02T03:04:05.000Z')

const sentRequest = async (
  env: Record<string, string>,
  options: OtlpTransportOptions = {}
) => {
  const restoreEnv = stubEnv({ ...CLEAR_ENV, ...env })
  const stub = stubFetch()
  try {
    const transport = createOtlpTransport({
      endpoint: 'http://collector:4318',
      ...options
    })
    transport.log('INFO', 'hello', { user: 'a' }, { time: FIXED_TIME })
    await transport.flush()
    const [call] = stub.calls
    if (!call) {
      throw new Error('no request was sent')
    }
    return call
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const isGzip = (bytes: Uint8Array | undefined) =>
  bytes !== undefined && bytes[0] === 0x1f && bytes[1] === 0x8b

describe('compression', () => {
  test("compression: 'gzip' sends a gzipped body with Content-Encoding", async () => {
    const plain = await sentRequest({})
    const call = await sentRequest({}, { compression: 'gzip' })

    expect(call.headers['content-encoding']).toBe('gzip')
    expect(isGzip(call.bytes)).toBe(true)
    expect(JSON.parse(await gunzip(call.bytes ?? new Uint8Array()))).toEqual(
      JSON.parse(plain.body)
    )
  })

  test('OTEL_EXPORTER_OTLP_COMPRESSION=gzip turns it on', async () => {
    const call = await sentRequest({ OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip' })

    expect(call.headers['content-encoding']).toBe('gzip')
    expect(isGzip(call.bytes)).toBe(true)
  })

  test('the logs variable wins over the generic one', async () => {
    const call = await sentRequest({
      OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip',
      OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'none'
    })

    expect(call.headers['content-encoding']).toBeUndefined()
    expect(call.bytes).toBeUndefined()
    expect(() => JSON.parse(call.body)).not.toThrow()
  })

  test('the option wins over the environment', async () => {
    const call = await sentRequest(
      { OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip' },
      { compression: 'none' }
    )

    expect(call.headers['content-encoding']).toBeUndefined()
    expect(call.bytes).toBeUndefined()
  })

  test('an env value is read case-insensitively', async () => {
    const call = await sentRequest({ OTEL_EXPORTER_OTLP_COMPRESSION: ' GZIP ' })

    expect(call.headers['content-encoding']).toBe('gzip')
    expect(isGzip(call.bytes)).toBe(true)
  })

  test('an unknown option value throws at creation', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() =>
        createOtlpTransport({
          compression: 'br' as never,
          endpoint: 'http://collector:4318'
        })
      ).toThrow("compression must be 'gzip' or 'none', got br")
    } finally {
      restoreEnv()
    }
  })

  test('an unknown env value is ignored with a warning', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const call = await sentRequest({
        OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip',
        OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'deflate'
      })

      expect(warn.mock.calls).toEqual([
        [
          "[logixlysia] OTLP: ignoring OTEL_EXPORTER_OTLP_LOGS_COMPRESSION='deflate'; expected 'gzip' or 'none'"
        ]
      ])
      expect(call.headers['content-encoding']).toBe('gzip')
    } finally {
      warn.mockRestore()
    }
  })

  test('an unknown value in the only variable sends plain JSON', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const call = await sentRequest({ OTEL_EXPORTER_OTLP_COMPRESSION: 'br' })

      expect(warn).toHaveBeenCalledTimes(1)
      expect(call.headers['content-encoding']).toBeUndefined()
      expect(call.bytes).toBeUndefined()
      expect(() => JSON.parse(call.body)).not.toThrow()
    } finally {
      warn.mockRestore()
    }
  })

  test('a whitespace-only env value counts as unset, with no warning', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const call = await sentRequest({
        OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip',
        OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: '  '
      })

      expect(warn).not.toHaveBeenCalled()
      expect(call.headers['content-encoding']).toBe('gzip')
    } finally {
      warn.mockRestore()
    }
  })

  test('a header the caller set is replaced, not doubled', async () => {
    const call = await sentRequest(
      {},
      { compression: 'gzip', headers: { 'Content-Encoding': 'identity' } }
    )

    expect(call.headers['content-encoding']).toBe('gzip')
  })

  test('default sends plain JSON', async () => {
    const call = await sentRequest({})

    expect(call.headers['content-encoding']).toBeUndefined()
    expect(call.bytes).toBeUndefined()
    expect(() => JSON.parse(call.body)).not.toThrow()
  })

  test('a retried request sends the same compressed bytes', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch([{ status: 503 }, { status: 200 }])
    try {
      const transport = createOtlpTransport({
        compression: 'gzip',
        endpoint: 'http://collector:4318',
        retries: 1
      })
      transport.log('INFO', 'hello')
      await transport.flush()

      const [first, second] = stub.calls
      expect(stub.calls).toHaveLength(2)
      expect(isGzip(first?.bytes)).toBe(true)
      expect(
        Buffer.from(first?.bytes ?? []).equals(Buffer.from(second?.bytes ?? []))
      ).toBe(true)
    } finally {
      stub.restore()
      restoreEnv()
    }
  })
})

const requestsFor = async (status: number) => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch([{ status }])
  try {
    const transport = createOtlpTransport({
      endpoint: 'http://collector:4318',
      retries: 1
    })
    transport.log('INFO', 'hello')
    await expect(transport.flush()).rejects.toThrow(`HTTP ${status}`)
    return stub.calls.length
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('retries', () => {
  test.each([400, 500, 501])('does not retry %i', async status => {
    expect(await requestsFor(status)).toBe(1)
  })

  test.each([408, 429, 502, 503, 504])('retries %i', async status => {
    expect(await requestsFor(status)).toBe(2)
  })
})
