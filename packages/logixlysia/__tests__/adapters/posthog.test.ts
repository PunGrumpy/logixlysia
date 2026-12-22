import { describe, expect, test } from 'bun:test'
import {
  createPostHogLogsTransport,
  createPostHogTransport
} from '../../src/posthog'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
  OTEL_SERVICE_NAME: undefined,
  POSTHOG_API_KEY: undefined,
  POSTHOG_HOST: undefined
}

interface CaptureBatch {
  api_key: string
  batch: {
    distinct_id: string
    event: string
    properties: Record<string, unknown>
    timestamp: string
    uuid?: string
  }[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

const eventIds = (body: string | undefined) =>
  (JSON.parse(body ?? '{}') as CaptureBatch).batch.map(event => event.uuid)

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
        severityText: string
      }[]
    }[]
  }[]
}

const logRecords = (body: string | undefined) =>
  (JSON.parse(body ?? '{}') as OtlpPayload).resourceLogs[0]?.scopeLogs[0]
    ?.logRecords ?? []

const attribute = (attributes: OtlpAttribute[] | undefined, key: string) =>
  attributes?.find(entry => entry.key === key)?.value

const serviceNamesSent = async (
  env: Record<string, string | undefined>,
  options: Parameters<typeof createPostHogLogsTransport>[0]
) => {
  const restoreEnv = stubEnv({ ...CLEAR_ENV, ...env })
  const stub = stubFetch()
  try {
    const transport = createPostHogLogsTransport({
      apiKey: 'phc_test',
      ...options
    })
    transport.log('INFO', 'hi')
    await transport.flush()
    const resource = (JSON.parse(stub.calls[0]?.body ?? '{}') as OtlpPayload)
      .resourceLogs[0]?.resource.attributes
    return resource?.filter(entry => entry.key === 'service.name')
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('logixlysia/posthog', () => {
  test('throws without an API key', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createPostHogTransport()).toThrow('POSTHOG_API_KEY')
    } finally {
      restoreEnv()
    }
  })

  test('captures events via the batch API', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, POSTHOG_API_KEY: 'phc_test' })
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport()
      transport.log('INFO', 'hello', {
        durationMs: 4,
        request: { method: 'GET', url: 'http://localhost/x' },
        status: 200
      })
      await transport.flush()

      const [call] = stub.calls
      expect(call?.url).toBe('https://us.i.posthog.com/batch/')

      const payload = JSON.parse(call?.body ?? '{}') as CaptureBatch
      expect(payload.api_key).toBe('phc_test')
      expect(payload.batch).toHaveLength(1)
      expect(payload.batch[0]).toMatchObject({
        distinct_id: 'logixlysia-server',
        event: 'logixlysia_log'
      })
      expect(payload.batch[0]?.properties).toMatchObject({
        durationMs: 4,
        level: 'INFO',
        message: 'hello',
        'request.method': 'GET',
        status: 200
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('throws for an invalid host', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() =>
        createPostHogTransport({ apiKey: 'phc_test', host: 'not a url' })
      ).toThrow('PostHog')
    } finally {
      restoreEnv()
    }
  })

  test('resolves distinct_id from the request context', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'who', { context: { userId: 'user-42' } })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch
      expect(payload.batch[0]?.distinct_id).toBe('user-42')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('maps a BigInt user id to distinct_id', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'x', { context: { userId: 42n } })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch
      expect(payload.batch[0]?.distinct_id).toBe('42')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('supports EU host and custom event name and identity field', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({
        apiKey: 'phc_test',
        distinctId: 'billing-service',
        distinctIdField: 'context.accountId',
        eventName: 'api_log',
        host: 'https://eu.i.posthog.com/'
      })
      transport.log('INFO', 'first', { context: { accountId: 'acct-1' } })
      transport.log('INFO', 'second', {})
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch
      expect(stub.calls[0]?.url).toBe('https://eu.i.posthog.com/batch/')
      expect(payload.batch[0]).toMatchObject({
        distinct_id: 'acct-1',
        event: 'api_log'
      })
      expect(payload.batch[1]?.distinct_id).toBe('billing-service')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sends records without a user as anonymous events', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'nobody', {})
      transport.log('INFO', 'someone', { context: { userId: 'user-42' } })
      await transport.flush()

      const [anonymous, identified] = (
        JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch
      ).batch
      expect(anonymous?.distinct_id).toBe('logixlysia-server')
      expect(anonymous?.properties.$process_person_profile).toBe(false)
      expect(identified?.distinct_id).toBe('user-42')
      expect(identified?.properties).not.toHaveProperty(
        '$process_person_profile'
      )
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('an event with a masked user id is sent as anonymous', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'masked', { context: { userId: '[REDACTED]' } })
      await transport.flush()

      const [event] = (JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch)
        .batch
      expect(event?.distinct_id).toBe('logixlysia-server')
      expect(event?.properties.$process_person_profile).toBe(false)
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('an explicit distinctId keeps its events identified', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({
        apiKey: 'phc_test',
        distinctId: 'billing-service'
      })
      transport.log('INFO', 'nobody', {})
      await transport.flush()

      const [event] = (JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch)
        .batch
      expect(event?.distinct_id).toBe('billing-service')
      expect(event?.properties).not.toHaveProperty('$process_person_profile')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('meta cannot overwrite level or message properties', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      transport.log('ERROR', 'real', { level: 'SPOOFED', message: 'spoofed' })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch
      expect(payload.batch[0]?.properties).toMatchObject({
        level: 'ERROR',
        message: 'real'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('gives each event its own uuid', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'one', {})
      transport.log('INFO', 'two', {})
      await transport.flush()

      const [first, second] = eventIds(stub.calls[0]?.body)
      expect(first).toMatch(UUID)
      expect(second).toMatch(UUID)
      expect(first).not.toBe(second)
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test("a body split after a 413 repeats each event's uuid", async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch([{ status: 413 }, { status: 200 }])
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'one', {})
      transport.log('INFO', 'two', {})
      await transport.flush()

      expect(stub.calls).toHaveLength(3)
      const whole = eventIds(stub.calls[0]?.body)
      for (const id of whole) {
        expect(id).toBeString()
      }
      expect([
        ...eventIds(stub.calls[1]?.body),
        ...eventIds(stub.calls[2]?.body)
      ]).toEqual(whole)
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test("a retried body repeats each event's uuid", async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch([{ status: 500 }, { status: 200 }])
    try {
      const transport = createPostHogTransport({
        apiKey: 'phc_test',
        retries: 1
      })
      transport.log('INFO', 'one', {})
      await transport.flush()

      expect(stub.calls).toHaveLength(2)
      expect(stub.calls[1]?.body).toBe(stub.calls[0]?.body ?? '')
      expect(eventIds(stub.calls[0]?.body)[0]).toBeString()
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sends context.sessionId as $session_id', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'in a session', {
        context: { sessionId: 'sess_1', userId: 'user_1' }
      })
      transport.log('INFO', 'no session', {})
      await transport.flush()

      const [withSession, without] = (
        JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch
      ).batch
      expect(withSession?.properties.$session_id).toBe('sess_1')
      expect(without?.properties).not.toHaveProperty('$session_id')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sessionIdField chooses another meta path', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({
        apiKey: 'phc_test',
        sessionIdField: 'session.id'
      })
      transport.log('INFO', 'in a session', { session: { id: 'sess_2' } })
      await transport.flush()

      const payload = JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch
      expect(payload.batch[0]?.properties.$session_id).toBe('sess_2')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test("turns off PostHog's location lookup unless the record has an address", async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogTransport({ apiKey: 'phc_test' })
      const user = { context: { userId: 'user_1' } }
      transport.log('INFO', 'default', user)
      transport.log('INFO', 'address', { ...user, $ip: '203.0.113.7' })
      transport.log('INFO', 'masked address', { ...user, $ip: '[REDACTED]' })
      transport.log('INFO', 'asked for', { ...user, $geoip_disable: false })
      await transport.flush()

      const { batch } = JSON.parse(stub.calls[0]?.body ?? '{}') as CaptureBatch
      expect(
        batch.map(({ properties }) => [
          properties.message,
          properties.$geoip_disable,
          properties.$ip
        ])
      ).toEqual([
        ['default', true, undefined],
        ['address', undefined, '203.0.113.7'],
        ['masked address', true, '[REDACTED]'],
        ['asked for', false, undefined]
      ])
    } finally {
      stub.restore()
      restoreEnv()
    }
  })
})

describe('createPostHogLogsTransport', () => {
  test('throws without an API key', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createPostHogLogsTransport()).toThrow('POSTHOG_API_KEY')
    } finally {
      restoreEnv()
    }
  })

  test('posts OTLP logs to the logs endpoint with the project token', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, POSTHOG_API_KEY: 'phc_test' })
    const stub = stubFetch()
    try {
      const transport = createPostHogLogsTransport()
      transport.log('INFO', 'hello', { status: 200 })
      await transport.flush()

      const [call] = stub.calls
      expect(call?.url).toBe('https://us.i.posthog.com/i/v1/logs')
      expect(call?.headers.authorization).toBe('Bearer phc_test')
      expect(call?.body).not.toContain('api_key')
      const records = logRecords(call?.body)
      expect(records).toHaveLength(1)
      expect(records[0]?.body.stringValue).toBe('hello')
      expect(records[0]?.severityText).toBe('INFO')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('honours host from the option and from POSTHOG_HOST, without a trailing slash', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      POSTHOG_API_KEY: 'phc_test',
      POSTHOG_HOST: 'https://eu.i.posthog.com/'
    })
    const stub = stubFetch()
    try {
      const fromEnv = createPostHogLogsTransport()
      fromEnv.log('INFO', 'env')
      await fromEnv.flush()
      const fromOption = createPostHogLogsTransport({
        host: 'https://posthog.example.com//'
      })
      fromOption.log('INFO', 'option')
      await fromOption.flush()

      expect(stub.calls.map(call => call.url)).toEqual([
        'https://eu.i.posthog.com/i/v1/logs',
        'https://posthog.example.com/i/v1/logs'
      ])
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('links a log to a person and a session', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogLogsTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'named', {
        context: { sessionId: 'sess_1', userId: 'user_1' }
      })
      transport.log('INFO', 'numeric', { context: { userId: 42 } })
      await transport.flush()

      const [named, numeric] = logRecords(stub.calls[0]?.body)
      expect(attribute(named?.attributes, 'posthogDistinctId')).toEqual({
        stringValue: 'user_1'
      })
      expect(attribute(named?.attributes, 'sessionId')).toEqual({
        stringValue: 'sess_1'
      })
      expect(attribute(numeric?.attributes, 'posthogDistinctId')).toEqual({
        stringValue: '42'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a masked user id sends no person link', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogLogsTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'masked', { context: { userId: '[REDACTED]' } })
      await transport.flush()

      const [record] = logRecords(stub.calls[0]?.body)
      expect(attribute(record?.attributes, 'posthogDistinctId')).toBeUndefined()
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sends no person link when the field resolves to nothing', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogLogsTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'anonymous', { context: { userId: '' } })
      transport.log('INFO', 'no context')
      await transport.flush()

      const records = logRecords(stub.calls[0]?.body)
      expect(records).toHaveLength(2)
      for (const record of records) {
        expect(
          attribute(record.attributes, 'posthogDistinctId')
        ).toBeUndefined()
        expect(attribute(record.attributes, 'sessionId')).toBeUndefined()
      }
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('distinctIdField and sessionIdField choose other meta paths', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogLogsTransport({
        apiKey: 'phc_test',
        distinctIdField: 'context.accountId',
        sessionIdField: 'session.id'
      })
      transport.log('INFO', 'custom', {
        context: {
          accountId: 'acct_1',
          sessionId: 'ignored',
          userId: 'ignored'
        },
        session: { id: 'sess_9' }
      })
      await transport.flush()

      const [record] = logRecords(stub.calls[0]?.body)
      expect(attribute(record?.attributes, 'posthogDistinctId')).toEqual({
        stringValue: 'acct_1'
      })
      expect(attribute(record?.attributes, 'sessionId')).toEqual({
        stringValue: 'sess_9'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('uses service.name from resourceAttributes when serviceName is unset', async () => {
    expect(
      await serviceNamesSent(
        {},
        { resourceAttributes: { 'service.name': 'from-attributes' } }
      )
    ).toEqual([
      { key: 'service.name', value: { stringValue: 'from-attributes' } }
    ])
  })

  test('falls back to OTEL_SERVICE_NAME', async () => {
    expect(
      await serviceNamesSent({ OTEL_SERVICE_NAME: 'from-env' }, {})
    ).toEqual([{ key: 'service.name', value: { stringValue: 'from-env' } }])
  })

  test('serviceName wins over resourceAttributes and OTEL_SERVICE_NAME', async () => {
    expect(
      await serviceNamesSent(
        { OTEL_SERVICE_NAME: 'from-env' },
        {
          resourceAttributes: { 'service.name': 'from-attributes' },
          serviceName: 'from-option'
        }
      )
    ).toEqual([{ key: 'service.name', value: { stringValue: 'from-option' } }])
  })

  test('resourceAttributes service.name wins over OTEL_SERVICE_NAME', async () => {
    expect(
      await serviceNamesSent(
        { OTEL_SERVICE_NAME: 'from-env' },
        { resourceAttributes: { 'service.name': 'from-attributes' } }
      )
    ).toEqual([
      { key: 'service.name', value: { stringValue: 'from-attributes' } }
    ])
  })

  test('defaults service.name to logixlysia', async () => {
    expect(await serviceNamesSent({}, {})).toEqual([
      { key: 'service.name', value: { stringValue: 'logixlysia' } }
    ])
  })

  test('the resolved person and session win over same-named meta keys', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createPostHogLogsTransport({ apiKey: 'phc_test' })
      transport.log('INFO', 'resolved', {
        context: { sessionId: 'sess_1', userId: 'user_1' },
        posthogDistinctId: 'from-meta',
        sessionId: 'from-meta'
      })
      transport.log('INFO', 'unresolved', {
        posthogDistinctId: 'kept',
        sessionId: 'kept-session'
      })
      await transport.flush()

      const [resolved, unresolved] = logRecords(stub.calls[0]?.body)
      const keyed = (
        record: typeof resolved,
        key: string
      ): OtlpAttribute[] | undefined =>
        record?.attributes.filter(entry => entry.key === key)
      expect(keyed(resolved, 'posthogDistinctId')).toEqual([
        { key: 'posthogDistinctId', value: { stringValue: 'user_1' } }
      ])
      expect(keyed(resolved, 'sessionId')).toEqual([
        { key: 'sessionId', value: { stringValue: 'sess_1' } }
      ])
      expect(keyed(unresolved, 'posthogDistinctId')).toEqual([
        { key: 'posthogDistinctId', value: { stringValue: 'kept' } }
      ])
      expect(keyed(unresolved, 'sessionId')).toEqual([
        { key: 'sessionId', value: { stringValue: 'kept-session' } }
      ])
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('uses serviceName for the service.name resource attribute', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const defaults = createPostHogLogsTransport({ apiKey: 'phc_test' })
      defaults.log('INFO', 'default')
      await defaults.flush()
      const named = createPostHogLogsTransport({
        apiKey: 'phc_test',
        resourceAttributes: { 'deployment.environment': 'prod' },
        serviceName: 'billing-api'
      })
      named.log('INFO', 'named')
      await named.flush()

      const resources = stub.calls.map(
        call =>
          (JSON.parse(call.body) as OtlpPayload).resourceLogs[0]?.resource
            .attributes
      )
      expect(attribute(resources[0], 'service.name')).toEqual({
        stringValue: 'logixlysia'
      })
      expect(attribute(resources[1], 'service.name')).toEqual({
        stringValue: 'billing-api'
      })
      expect(attribute(resources[1], 'deployment.environment')).toEqual({
        stringValue: 'prod'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })
})
