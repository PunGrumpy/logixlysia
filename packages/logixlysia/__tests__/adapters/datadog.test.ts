import { describe, expect, test } from 'bun:test'
import { createDatadogTransport } from '../../src/datadog'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
  DD_API_KEY: undefined,
  DD_ENV: undefined,
  DD_HOSTNAME: undefined,
  DD_SERVICE: undefined,
  DD_SITE: undefined,
  DD_TAGS: undefined,
  DD_VERSION: undefined
}

const sentEvent = async (
  env: Record<string, string>,
  tags?: Record<string, string>
): Promise<Record<string, unknown> | undefined> => {
  const restoreEnv = stubEnv({ ...CLEAR_ENV, ...env })
  const stub = stubFetch()
  try {
    const transport = createDatadogTransport({ apiKey: 'dd-key', tags })
    transport.log('INFO', 'hi')
    await transport.flush()
    const events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
      string,
      unknown
    >[]
    return events[0]
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('logixlysia/datadog', () => {
  test('throws without an API key', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createDatadogTransport()).toThrow('DD_API_KEY')
    } finally {
      restoreEnv()
    }
  })

  test('sends logs to the v2 intake with status and meta', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      DD_API_KEY: 'dd-key',
      DD_SERVICE: 'my-api'
    })
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport({ tags: { team: 'backend' } })
      transport.log('WARNING', 'careful', {
        request: { method: 'GET', url: 'http://localhost/x' },
        status: 429
      })
      await transport.flush()

      const [call] = stub.calls
      expect(call?.url).toBe(
        'https://http-intake.logs.datadoghq.com/api/v2/logs'
      )
      expect(call?.headers['dd-api-key']).toBe('dd-key')

      const logs = JSON.parse(call?.body ?? '[]') as Record<string, unknown>[]
      expect(logs).toHaveLength(1)
      expect(logs[0]).toMatchObject({
        ddsource: 'logixlysia',
        ddtags: 'team:backend',
        http: { status_code: 429 },
        message: 'careful',
        request: { method: 'GET', url: 'http://localhost/x' },
        service: 'my-api',
        status: 'warning'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test("the record's service names the service when the adapter has none", async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport({ apiKey: 'dd-key' })
      transport.log('INFO', 'hi', { service: 'checkout' })
      await transport.flush()

      const events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events[0]?.service).toBe('checkout')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('the service option wins over the record', async () => {
    let restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const withOption = createDatadogTransport({
        apiKey: 'dd-key',
        service: 'api'
      })
      withOption.log('INFO', 'hi', { service: 'checkout' })
      await withOption.flush()

      let events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events[0]?.service).toBe('api')

      restoreEnv()
      restoreEnv = stubEnv({ ...CLEAR_ENV, DD_SERVICE: 'from-env' })
      const withEnvironment = createDatadogTransport({ apiKey: 'dd-key' })
      withEnvironment.log('INFO', 'hi', { service: 'checkout' })
      await withEnvironment.flush()

      events = JSON.parse(stub.calls[1]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events[0]?.service).toBe('from-env')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a record service that is not a non-empty string is ignored', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport({ apiKey: 'dd-key' })
      transport.log('INFO', 'empty', { service: '' })
      transport.log('INFO', 'number', { service: 42 })
      await transport.flush()

      const events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events[0]?.service).toBe('logixlysia')
      expect(events[1]?.service).toBe('logixlysia')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('throws for a site that produces an invalid URL', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() =>
        createDatadogTransport({ apiKey: 'dd-key', site: 'bad site' })
      ).toThrow('Datadog')
    } finally {
      restoreEnv()
    }
  })

  test('respects the DD_SITE region', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, DD_SITE: 'datadoghq.eu' })
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport({ apiKey: 'dd-key' })
      transport.log('INFO', 'hi')
      await transport.flush()
      expect(stub.calls[0]?.url).toBe(
        'https://http-intake.logs.datadoghq.eu/api/v2/logs'
      )
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('serializes BigInts and circular references instead of dropping the batch', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, DD_API_KEY: 'dd-key' })
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport()
      const node: Record<string, unknown> = { name: 'n' }
      node.self = node
      transport.log('INFO', 'a', { id: 1n })
      transport.log('INFO', 'b', { ok: true })
      transport.log('INFO', 'c', { node })
      await transport.flush()

      expect(stub.calls).toHaveLength(1)
      const events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events).toHaveLength(3)
      expect(events[0]?.id).toBe('1')
      expect(events[1]?.ok).toBe(true)
      expect(events[2]?.node).toMatchObject({ self: '[Circular]' })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  describe('ddtags from DD_ENV, DD_VERSION and DD_TAGS', () => {
    test('DD_ENV and DD_VERSION become env and version tags', async () => {
      const event = await sentEvent({ DD_ENV: 'prod', DD_VERSION: '1.2.3' })
      expect(event?.ddtags).toBe('env:prod,version:1.2.3')
    })

    test('comma-separated DD_TAGS are sent as they are', async () => {
      const event = await sentEvent({ DD_TAGS: 'team:core,tier:1' })
      expect(event?.ddtags).toBe('team:core,tier:1')
    })

    test('space-separated DD_TAGS are joined with commas', async () => {
      const event = await sentEvent({ DD_TAGS: 'team:core tier:1' })
      expect(event?.ddtags).toBe('team:core,tier:1')
    })

    test('DD_TAGS, then DD_ENV, then the tags option', async () => {
      const event = await sentEvent(
        { DD_ENV: 'prod', DD_TAGS: 'team:core' },
        { region: 'eu' }
      )
      expect(event?.ddtags).toBe('team:core,env:prod,region:eu')
    })

    test('DD_ENV wins over an env tag in DD_TAGS', async () => {
      const event = await sentEvent({ DD_ENV: 'prod', DD_TAGS: 'env:staging' })
      expect(event?.ddtags).toBe('env:prod')
    })

    test('the tags option wins over DD_ENV', async () => {
      const event = await sentEvent({ DD_ENV: 'prod' }, { env: 'canary' })
      expect(event?.ddtags).toBe('env:canary')
    })

    test('no ddtags when none of the variables or the option is set', async () => {
      const event = await sentEvent({})
      expect(event).toBeDefined()
      expect(event).not.toHaveProperty('ddtags')
    })

    test('a DD_TAGS entry without a colon is sent bare', async () => {
      const event = await sentEvent({ DD_TAGS: 'standalone' })
      expect(event?.ddtags).toBe('standalone')
    })
  })
})
