import { describe, expect, test } from 'bun:test'
import {
  createPostHogLogsTransport,
  createPostHogTransport
} from '../../src/posthog'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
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
  }[]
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
