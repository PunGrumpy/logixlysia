import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createLogger } from '../../src/logger'
import { spyConsole } from '../_helpers/console'
import { createTempDir, removeTempDir } from '../_helpers/tmp'
import { waitFor } from '../_helpers/wait-for'

const FILE_LINE =
  /INFO GET \/users\/\[REDACTED\]\?token=redacted&page=2 - \S+ hello\n$/u
const SECRETS = ['203.0.113.7', 'abc.def.ghi', 's3cr3t', 'user@example.com']

let dir = ''
beforeEach(async () => {
  dir = await createTempDir()
})
afterEach(async () => {
  await removeTempDir(dir)
})

test('every sink of the prod preset sees the request redacted', async () => {
  const transport = mock<(lvl: unknown, msg: unknown, meta?: unknown) => void>(
    () => {}
  )
  const logFilePath = path.join(dir, 'app.log')
  const logger = createLogger({
    config: {
      customLogFormat: '{method} {pathname} {ip}',
      ip: true,
      logFilePath,
      logFilter: { level: ['INFO'] },
      logQueryParams: true,
      transports: [{ log: transport }]
    },
    preset: 'prod'
  })
  const request = new Request(
    'http://localhost/users/user@example.com?token=abc.def.ghi&page=2',
    {
      headers: {
        authorization: 'Bearer abc.def.ghi',
        cookie: 'session=s3cr3t',
        'x-forwarded-for': '203.0.113.7, 10.0.0.2'
      }
    }
  )
  const { spies, restore } = spyConsole(['info'])

  try {
    logger.info(request, 'hello')
  } finally {
    restore()
  }

  const [line] = spies.info.mock.calls[0] as [string]
  const redactedRequest = {
    method: 'GET',
    url: 'http://localhost/users/[REDACTED]?token=redacted&page=2'
  }
  expect((JSON.parse(line) as { request: unknown }).request).toEqual(
    redactedRequest
  )

  const meta = transport.mock.calls[0]?.[2] as { request: unknown }
  expect(meta.request).toEqual(redactedRequest)

  const readLog = (): string =>
    existsSync(logFilePath) ? readFileSync(logFilePath, 'utf-8') : ''
  await waitFor(() => readLog() !== '')
  const file = readLog()
  expect(file).toMatch(FILE_LINE)

  for (const output of [line, JSON.stringify(meta), file]) {
    for (const secret of SECRETS) {
      expect(output).not.toContain(secret)
    }
  }
  expect(request.headers.get('authorization')).toBe('Bearer abc.def.ghi')
})

type TransportLog = (lvl: unknown, msg: unknown, meta?: unknown) => void

const requestsSeenBy = (transport: ReturnType<typeof mock<TransportLog>>) =>
  transport.mock.calls.map(
    call => (call[2] as { request: { url: string } }).request
  )

test('every line of a request carries the same redacted request', () => {
  const transport = mock<TransportLog>(() => {})
  const logger = createLogger({
    config: {
      autoRedact: true,
      consoleFormat: 'json',
      disableFileLogging: true,
      logQueryParams: true,
      transports: [{ log: transport }]
    }
  })
  const request = new Request(
    'http://localhost/users/user@example.com?token=abc.def.ghi&page=2',
    { headers: { authorization: 'Bearer abc.def.ghi' } }
  )
  const { spies, restore } = spyConsole(['info', 'warn'])

  try {
    logger.info(request, 'one')
    logger.info(request, 'two')
    logger.warn(request, 'three')
  } finally {
    restore()
  }

  const lines = [...spies.info.mock.calls, ...spies.warn.mock.calls].map(
    call => call[0] as string
  )
  expect(lines).toHaveLength(3)
  const redactedRequest = {
    method: 'GET',
    url: 'http://localhost/users/[REDACTED]?token=redacted&page=2'
  }
  for (const line of lines) {
    expect((JSON.parse(line) as { request: unknown }).request).toEqual(
      redactedRequest
    )
  }
  const seen = requestsSeenBy(transport)
  expect(seen).toHaveLength(3)
  for (const loggedRequest of seen) {
    expect(loggedRequest).toEqual(redactedRequest)
  }
  for (const output of [...lines, JSON.stringify(seen)]) {
    expect(output).not.toContain('abc.def.ghi')
    expect(output).not.toContain('user@example.com')
  }
})

test('two loggers with different rules redact the same request by their own rules', () => {
  const first = mock<TransportLog>(() => {})
  const second = mock<TransportLog>(() => {})
  const config = {
    autoRedact: true,
    disableInternalLogger: true,
    logQueryParams: true
  }
  const firstLogger = createLogger({
    config: { ...config, transports: [{ log: first }] }
  })
  const secondLogger = createLogger({
    config: { ...config, redactKeys: ['page'], transports: [{ log: second }] }
  })
  const request = new Request('http://localhost/orders?page=7&sort=asc')

  firstLogger.info(request, 'first')
  secondLogger.info(request, 'second')
  firstLogger.info(request, 'first again')

  expect(requestsSeenBy(first).map(seen => seen.url)).toEqual([
    'http://localhost/orders?page=7&sort=asc',
    'http://localhost/orders?page=7&sort=asc'
  ])
  expect(requestsSeenBy(second).map(seen => seen.url)).toEqual([
    'http://localhost/orders?page=redacted&sort=asc'
  ])
})

test('a later line sees the headers redacted as the first did', () => {
  const logger = createLogger({
    config: {
      autoRedact: true,
      customLogFormat: '{method} {pathname} {ip}',
      disableFileLogging: true,
      ip: true
    }
  })
  const request = new Request('http://localhost/a', {
    headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.2' }
  })
  const { spies, restore } = spyConsole(['info'])

  try {
    logger.info(request, 'one')
    logger.info(request, 'two')
  } finally {
    restore()
  }

  const lines = spies.info.mock.calls.map(call => call[0] as string)
  expect(lines).toEqual(['GET     /a [REDACTED]', 'GET     /a [REDACTED]'])
  for (const line of lines) {
    expect(line).not.toContain('203.0.113.7')
  }
})
