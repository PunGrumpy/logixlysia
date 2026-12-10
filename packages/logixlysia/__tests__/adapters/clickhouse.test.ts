import { describe, expect, test } from 'bun:test'
import { createClickHouseTransport } from '../../src/clickhouse'
import type { ClickHouseTransportOptions } from '../../src/clickhouse'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
  CLICKHOUSE_DATABASE: undefined,
  CLICKHOUSE_PASSWORD: undefined,
  CLICKHOUSE_TABLE: undefined,
  CLICKHOUSE_URL: undefined,
  CLICKHOUSE_USERNAME: undefined
}

const insertUrl = async (
  options: ClickHouseTransportOptions
): Promise<string | undefined> => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch()
  try {
    const transport = createClickHouseTransport(options)
    transport.log('INFO', 'hi')
    await transport.flush()
    return stub.calls[0]?.url
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('logixlysia/clickhouse', () => {
  test('rejects identifiers that are not plain names', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() =>
        createClickHouseTransport({ table: 'logs; DROP TABLE users' })
      ).toThrow('invalid table')
    } finally {
      restoreEnv()
    }
  })

  test('inserts JSONEachRow rows with flattened attributes', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createClickHouseTransport({
        password: 'secret',
        username: 'writer'
      })
      transport.log('INFO', 'hello', {
        context: { requestId: 'r1' },
        status: 200
      })
      transport.log('ERROR', 'boom', { status: 500 })
      await transport.flush()

      const [call] = stub.calls
      const url = new URL(call?.url ?? '')
      expect(url.origin).toBe('http://localhost:8123')
      expect(url.searchParams.get('query')).toBe(
        'INSERT INTO default.logs FORMAT JSONEachRow'
      )
      expect(url.searchParams.get('date_time_input_format')).toBe('best_effort')
      expect(call?.headers['x-clickhouse-user']).toBe('writer')
      expect(call?.headers['x-clickhouse-key']).toBe('secret')

      const rows = (call?.body ?? '')
        .split('\n')
        .map(line => JSON.parse(line) as Record<string, unknown>)
      expect(rows).toHaveLength(2)
      expect(rows[0]).toMatchObject({
        attributes: { 'context.requestId': 'r1', status: '200' },
        level: 'INFO',
        message: 'hello'
      })
      expect(rows[1]).toMatchObject({ level: 'ERROR', message: 'boom' })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('keeps a logged __proto__ field in the attributes map', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createClickHouseTransport()
      transport.log('INFO', 'hello', JSON.parse('{"__proto__":"x","a":1}'))
      await transport.flush()

      const row = JSON.parse(stub.calls[0]?.body ?? '{}') as {
        attributes: Record<string, string>
      }
      expect(
        Object.getOwnPropertyDescriptor(row.attributes, '__proto__')?.value
      ).toBe('x')
      expect(row.attributes.a).toBe('1')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('throws for an invalid URL', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createClickHouseTransport({ url: 'not a url' })).toThrow(
        'ClickHouse'
      )
    } finally {
      restoreEnv()
    }
  })

  test('reads connection settings from the environment', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      CLICKHOUSE_DATABASE: 'observability',
      CLICKHOUSE_TABLE: 'app_logs',
      CLICKHOUSE_URL: 'http://clickhouse:8123/'
    })
    const stub = stubFetch()
    try {
      const transport = createClickHouseTransport()
      transport.log('INFO', 'hi')
      await transport.flush()

      const url = new URL(stub.calls[0]?.url ?? '')
      expect(url.origin).toBe('http://clickhouse:8123')
      expect(url.searchParams.get('query')).toBe(
        'INSERT INTO observability.app_logs FORMAT JSONEachRow'
      )
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('the default insert URL is unchanged', async () => {
    expect(await insertUrl({})).toBe(
      'http://localhost:8123/?date_time_input_format=best_effort&query=INSERT+INTO+default.logs+FORMAT+JSONEachRow'
    )
  })

  test.each([
    [{ asyncInsert: true }, '1', '1'],
    [{ asyncInsert: true, waitForAsyncInsert: true }, '1', '1'],
    [{ asyncInsert: true, waitForAsyncInsert: false }, '1', '0'],
    [{ asyncInsert: false }, '0', null],
    [{ waitForAsyncInsert: false }, null, null],
    [{ asyncInsert: false, waitForAsyncInsert: true }, '0', null]
  ] as const)(
    'with %p sends async_insert=%p and wait_for_async_insert=%p',
    async (options, asyncInsert, waitForAsyncInsert) => {
      const url = new URL((await insertUrl(options)) ?? '')
      expect(url.searchParams.get('async_insert')).toBe(asyncInsert)
      expect(url.searchParams.get('wait_for_async_insert')).toBe(
        waitForAsyncInsert
      )
    }
  )

  test('waitForAsyncInsert alone leaves the URL as it is by default', async () => {
    expect(await insertUrl({ waitForAsyncInsert: false })).toBe(
      await insertUrl({})
    )
  })

  test('async inserts keep the other parameters', async () => {
    const url = new URL(
      (await insertUrl({
        asyncInsert: true,
        database: 'observability',
        table: 'app_logs'
      })) ?? ''
    )
    expect(url.searchParams.get('query')).toBe(
      'INSERT INTO observability.app_logs FORMAT JSONEachRow'
    )
    expect(url.searchParams.get('date_time_input_format')).toBe('best_effort')
    expect(url.searchParams.get('async_insert')).toBe('1')
  })

  test.each([
    [{ asyncInsert: 'true' }, 'asyncInsert must be true or false, got string'],
    [{ asyncInsert: 1 }, 'asyncInsert must be true or false, got number'],
    [{ asyncInsert: null }, 'asyncInsert must be true or false, got null'],
    [
      { waitForAsyncInsert: 'false' },
      'waitForAsyncInsert must be true or false, got string'
    ]
  ])('rejects options that are not booleans: %p', (options, detail) => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createClickHouseTransport(options as never)).toThrow(
        `[logixlysia] ClickHouse transport: ${detail}`
      )
    } finally {
      restoreEnv()
    }
  })
})
