import {
  createAdapterTransport,
  defaultBody,
  envString,
  flattenMeta,
  stripTrailingSlashes,
  transportError
} from './adapters/shared'
import type {
  AdapterTransport,
  BatchTransportOptions,
  LogEntry
} from './adapters/shared'

const DEFAULT_URL = 'http://localhost:8123'
const DEFAULT_DATABASE = 'default'
const DEFAULT_TABLE = 'logs'
const IDENTIFIER = /^[A-Za-z0-9_]+$/u

export interface ClickHouseTransportOptions extends BatchTransportOptions {
  /**
   * `true` sends `async_insert=1`: the server buffers small inserts and
   * writes them as one part, which makes "too many parts" less likely when
   * many instances send small batches. `false` sends `async_insert=0`.
   * Unset, nothing is sent and the server's own setting decides, which is
   * on from ClickHouse 26.2.
   */
  asyncInsert?: boolean
  /**
   * Target database.
   * Falls back to `CLICKHOUSE_DATABASE`.
   * @default 'default'
   */
  database?: string
  /**
   * Password, sent as the `X-ClickHouse-Key` header.
   * Falls back to `CLICKHOUSE_PASSWORD`.
   */
  password?: string
  /**
   * Target table. Expected columns: `timestamp DateTime64(3)`,
   * `level LowCardinality(String)`, `message String`,
   * `attributes Map(String, String)`.
   * Falls back to `CLICKHOUSE_TABLE`.
   * @default 'logs'
   */
  table?: string
  /**
   * ClickHouse HTTP interface base URL.
   * Falls back to `CLICKHOUSE_URL`.
   * @default 'http://localhost:8123'
   */
  url?: string
  /**
   * Username, sent as the `X-ClickHouse-User` header.
   * Falls back to `CLICKHOUSE_USERNAME`.
   */
  username?: string
  /**
   * With `asyncInsert`, wait until the server has written the data before it
   * answers (`wait_for_async_insert=1`), so a failed insert still reaches
   * `onError` and `onDropped`. `false` answers as soon as the data is queued,
   * and an insert that fails later is not reported. Ignored unless
   * `asyncInsert` is `true`.
   * @default true
   */
  waitForAsyncInsert?: boolean
}

const validIdentifier = (value: string, kind: string): string => {
  if (!IDENTIFIER.test(value)) {
    throw transportError(
      'ClickHouse',
      `invalid ${kind} '${value}'. Only letters, digits, and underscores are allowed`
    )
  }
  return value
}

const booleanOption = (name: string, value: unknown): boolean | undefined => {
  if (value === undefined || typeof value === 'boolean') {
    return value
  }
  throw transportError(
    'ClickHouse',
    `${name} must be true or false, got ${value === null ? 'null' : typeof value}`
  )
}

const toRow = (entry: LogEntry): string => {
  // `Object.fromEntries` defines own properties, so a `__proto__` key is kept.
  const attributes = Object.fromEntries(
    Object.entries(flattenMeta(entry.meta)).map(([key, value]) => [
      key,
      String(value)
    ])
  )
  return JSON.stringify({
    attributes,
    level: entry.level,
    message: defaultBody(entry),
    timestamp: entry.timestamp.toISOString()
  })
}

/**
 * Creates a transport that inserts logs into a ClickHouse table over the HTTP
 * interface using `JSONEachRow`. Rows carry `timestamp`, `level`, `message`,
 * and an `attributes` map of the flattened meta (`request.method`,
 * `context.requestId`, …) with values rendered as strings.
 *
 * @throws {Error} When the database or table name is not a plain identifier,
 * or `asyncInsert` or `waitForAsyncInsert` is not a boolean.
 */
export const createClickHouseTransport = (
  options: ClickHouseTransportOptions = {}
): AdapterTransport => {
  const baseUrl = stripTrailingSlashes(
    options.url ?? envString('CLICKHOUSE_URL') ?? DEFAULT_URL
  )
  const database = validIdentifier(
    options.database ?? envString('CLICKHOUSE_DATABASE') ?? DEFAULT_DATABASE,
    'database'
  )
  const table = validIdentifier(
    options.table ?? envString('CLICKHOUSE_TABLE') ?? DEFAULT_TABLE,
    'table'
  )
  const username = options.username ?? envString('CLICKHOUSE_USERNAME')
  const password = options.password ?? envString('CLICKHOUSE_PASSWORD')
  const asyncInsert = booleanOption('asyncInsert', options.asyncInsert)
  const waitForAsyncInsert = booleanOption(
    'waitForAsyncInsert',
    options.waitForAsyncInsert
  )

  const query = new URLSearchParams({
    date_time_input_format: 'best_effort',
    query: `INSERT INTO ${database}.${table} FORMAT JSONEachRow`
  })
  if (asyncInsert !== undefined) {
    query.set('async_insert', asyncInsert ? '1' : '0')
  }
  if (asyncInsert === true) {
    query.set('wait_for_async_insert', waitForAsyncInsert === false ? '0' : '1')
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  }
  if (username) {
    headers['X-ClickHouse-User'] = username
  }
  if (password) {
    headers['X-ClickHouse-Key'] = password
  }

  return createAdapterTransport({
    encode: entry => ({ text: toRow(entry) }),
    headers,
    name: 'ClickHouse',
    options,
    url: `${baseUrl}/?${query.toString()}`,
    write: records => records.map(record => record.text).join('\n')
  })
}

export type { AdapterTransport } from './adapters/shared'
