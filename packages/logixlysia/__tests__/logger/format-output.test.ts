import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import type { Options } from '../../src/interfaces'
import {
  buildContextTreeLines,
  formatDuration,
  formatLogOutput
} from '../../src/logger/create-logger'
import { redactRequest } from '../../src/utils/redact'
import { precomputedFor } from '../_helpers/precomputed'
import { createMockRequest } from '../_helpers/request'

const DIGITS_ONLY_REGEX = /^\d+$/u

describe('formatDuration', () => {
  test('formats sub-second requests as ms', () => {
    expect(formatDuration(0)).toBe('0ms')
    expect(formatDuration(12)).toBe('12ms')
    expect(formatDuration(999)).toBe('999ms')
  })

  test('formats 1s+ with s suffix', () => {
    expect(formatDuration(1000)).toBe('1s')
    expect(formatDuration(1500)).toBe('1.5s')
    expect(formatDuration(10_500)).toBe('11s')
  })

  test('formats fractional ms under 1ms', () => {
    expect(formatDuration(0.34)).toBe('0.34ms')
  })
})

const baseOptions = (overrides?: Options): Options => ({
  config: {
    useColors: false,
    ...overrides?.config
  }
})

describe('formatLogOutput', () => {
  test('includes path, status, and level word in main line', () => {
    const request = createMockRequest('http://localhost/api/hello')
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: { status: 200 },
      level: 'INFO',
      options: baseOptions(),
      precomputed: precomputedFor(request),
      request,
      store
    })

    expect(out.main).toContain('/api/hello')
    expect(out.main).toContain('200')
    expect(out.main).toContain('GET')
    expect(out.main).toContain('INFO')
    expect(out.contextLines).toEqual([])
  })

  test('appends context tree when context object is non-empty', () => {
    const request = createMockRequest('http://localhost/x')
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: {
        context: { feature: 'test', userId: 42 },
        status: 200
      },
      level: 'INFO',
      options: baseOptions(),
      precomputed: precomputedFor(request),
      request,
      store
    })

    expect(out.contextLines.length).toBe(2)
    expect(out.contextLines[0]).toContain('├─')
    expect(out.contextLines[0]).toContain('feature')
    expect(out.contextLines[1]).toContain('└─')
    expect(out.contextLines[1]).toContain('userId')
    expect(out.contextLines[1]).toContain('42')
    expect(out.main).not.toContain('"userId"')
  })

  test('inlines JSON context when showContextTree is false', () => {
    const request = createMockRequest('http://localhost/x')
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: {
        context: { a: 1 },
        status: 200
      },
      level: 'INFO',
      options: baseOptions({
        config: {
          customLogFormat: '{pathname} {context}',
          showContextTree: false,
          useColors: false
        }
      }),
      precomputed: precomputedFor(request),
      request,
      store
    })

    expect(out.contextLines).toEqual([])
    expect(out.main).toContain('{"a":1}')
  })

  test('includes query params in pathname when logQueryParams is true', () => {
    const request = createMockRequest(
      'http://localhost/api/hello?foo=bar&baz=123'
    )
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: { status: 200 },
      level: 'INFO',
      options: baseOptions({
        config: { logQueryParams: true }
      }),
      precomputed: precomputedFor(request),
      request,
      store
    })

    expect(out.main).toContain('/api/hello?foo=bar&baz=123')
  })

  test('supports explicit {query} token', () => {
    const request = createMockRequest('http://localhost/api/hello?a=b')
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: { status: 200 },
      level: 'INFO',
      options: baseOptions({
        config: {
          customLogFormat: '{pathname} > {query}'
        }
      }),
      precomputed: precomputedFor(request),
      request,
      store
    })

    expect(out.main).toBe('/api/hello > ?a=b')
  })

  test('includes service token when configured', () => {
    const request = createMockRequest('http://localhost/')
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: { status: 200 },
      level: 'INFO',
      options: baseOptions({
        config: { service: 'my-api', useColors: false }
      }),
      precomputed: precomputedFor(request),
      request,
      store
    })

    expect(out.main).toContain('[my-api]')
  })

  test('includes statusText token in custom format', () => {
    const request = createMockRequest('http://localhost/not-found')
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: { status: 404 },
      level: 'INFO',
      options: baseOptions({
        config: {
          customLogFormat: '{status} {statusText} {pathname}',
          useColors: false
        }
      }),
      precomputed: precomputedFor(request),
      request,
      store
    })

    expect(out.main).toContain('404')
    expect(out.main).toContain('Not Found')
    expect(out.main).toContain('/not-found')
  })

  test('redacted request masks email in pathname and IP in {ip} token', () => {
    const request = createMockRequest(
      'http://localhost/user/test@example.com/x',
      {
        headers: { 'x-forwarded-for': '192.168.1.1' }
      }
    )
    const redacted = redactRequest(request)
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: { status: 200 },
      level: 'INFO',
      options: baseOptions({
        config: {
          customLogFormat: '{pathname} {ip}',
          ip: true,
          useColors: false
        }
      }),
      precomputed: precomputedFor(redacted),
      request: redacted,
      store
    })

    expect(out.main).toContain('/user/[REDACTED]/x')
    expect(out.main).not.toContain('test@example.com')
    expect(out.main).toContain('[REDACTED]')
    expect(out.main).not.toContain('192.168.1.1')
  })

  test('renders tokens skipped by the default format when explicitly requested', () => {
    const request = createMockRequest('http://localhost/api/hello', {
      headers: { 'x-forwarded-for': '10.0.0.1' }
    })
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: { status: 200 },
      level: 'INFO',
      options: baseOptions({
        config: { customLogFormat: '{epoch} {ip}', ip: true, useColors: false }
      }),
      precomputed: precomputedFor(request),
      request,
      store
    })

    const [epochToken, ipToken] = out.main.split(' ')
    expect(epochToken).toMatch(DIGITS_ONLY_REGEX)
    expect(ipToken).toBe('10.0.0.1')
  })

  test('speed token appears when duration exceeds verySlowThreshold', () => {
    const request = createMockRequest('http://localhost/slow')
    const store = { beforeTime: 0n }
    const out = formatLogOutput({
      data: { status: 200 },
      level: 'INFO',
      options: baseOptions({
        config: {
          slowThreshold: 500,
          useColors: false,
          verySlowThreshold: 1000
        }
      }),
      precomputed: precomputedFor(request, 1200),
      request,
      store
    })

    expect(out.main).toContain('⚡ slow')
  })
})

const STANDARD_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/u

const renderTimestamp = (translateTime: string): string => {
  const request = createMockRequest('http://localhost/x')
  const store = { beforeTime: 0n }
  const out = formatLogOutput({
    data: { status: 200 },
    level: 'INFO',
    options: {
      config: {
        customLogFormat: '{now}',
        timestamp: { translateTime },
        useColors: false
      }
    },
    precomputed: precomputedFor(request),
    request,
    store
  })
  return out.main
}

describe('formatLogOutput timestamp prefixes', () => {
  afterEach(() => {
    setSystemTime()
  })

  test("'SYS:standard' renders the standard local pattern", () => {
    setSystemTime(new Date(2026, 0, 2, 3, 4, 5, 123))
    expect(renderTimestamp('SYS:standard')).toMatch(STANDARD_TIMESTAMP_REGEX)
  })

  test("'SYS:STANDARD' renders the standard local pattern", () => {
    setSystemTime(new Date(2026, 0, 2, 3, 4, 5, 123))
    expect(renderTimestamp('SYS:STANDARD')).toMatch(STANDARD_TIMESTAMP_REGEX)
  })

  test("'UTC:Standard' renders the standard UTC pattern", () => {
    setSystemTime(new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 123)))
    expect(renderTimestamp('UTC:Standard')).toBe('2026-01-02 03:04:05.123')
  })

  test("a bare 'STANDARD' renders the standard local pattern", () => {
    setSystemTime(new Date(2026, 0, 2, 3, 4, 5, 123))
    expect(renderTimestamp('STANDARD')).toMatch(STANDARD_TIMESTAMP_REGEX)
  })

  test("'UTC:HH:MM' renders the UTC hour and minute", () => {
    const fixed = new Date(Date.UTC(2026, 0, 2, 13, 45, 0))
    setSystemTime(fixed)
    expect(renderTimestamp('UTC:HH:MM')).toBe(
      `${String(fixed.getUTCHours()).padStart(2, '0')}:${String(
        fixed.getUTCMinutes()
      ).padStart(2, '0')}`
    )
  })

  test('a bare pattern keeps local-time behaviour', () => {
    const fixed = new Date(2026, 0, 2, 13, 45, 0)
    setSystemTime(fixed)
    expect(renderTimestamp('HH:MM')).toBe(
      `${String(fixed.getHours()).padStart(2, '0')}:${String(
        fixed.getMinutes()
      ).padStart(2, '0')}`
    )
  })
})

describe('buildContextTreeLines', () => {
  test('adds error line for ERROR level with error field', () => {
    const lines = buildContextTreeLines(
      'ERROR',
      { error: new Error('nope') },
      { config: { useColors: false } }
    )

    expect(lines.length).toBe(2)
    expect(lines[0]).toContain('error')
    expect(lines[0]).toContain('nope')
    expect(lines[1]).toContain('error.at')
    expect(lines[1]).toContain('format-output.test.ts:')
  })

  test('omits error.at when every frame is in node_modules or the runtime', () => {
    const error = new Error('x')
    error.stack =
      'Error: x\n    at a (/app/node_modules/x/index.js:1:1)\n    at node:internal/process/task_queues:95:5'

    const lines = buildContextTreeLines(
      'ERROR',
      { error },
      { config: { useColors: false } }
    )

    expect(lines.length).toBe(1)
    expect(lines.some(l => l.includes('error.at'))).toBe(false)
  })

  test('strips the file:// prefix from a bare stack frame', () => {
    const error = new Error('x')
    error.stack = 'Error: x\n    at file:///tmp/app/src/x.ts:3:4'

    const lines = buildContextTreeLines(
      'ERROR',
      { error },
      { config: { useColors: false } }
    )

    expect(lines[1]).toContain('/tmp/app/src/x.ts:3:4')
    expect(lines[1]).not.toContain('file://')
  })

  test('keeps the whole path of a frame whose directory has a space', () => {
    const error = new Error('x')
    error.stack =
      'Error: x\n    at pay (/home/me/My Projects/app/src/pay.ts:42:11)'

    const lines = buildContextTreeLines(
      'ERROR',
      { error },
      { config: { useColors: false } }
    )

    expect(lines[1]).toContain('/home/me/My Projects/app/src/pay.ts:42:11')
    expect(lines[1]).not.toContain('pay (')
  })

  test('keeps a Windows-style frame path whole', () => {
    const error = new Error('x')
    error.stack =
      'Error: x\n    at a (C:\\app\\node_modules\\x\\index.js:1:1)\n    at pay (C:\\app\\src\\pay.ts:42:11)'

    const lines = buildContextTreeLines(
      'ERROR',
      { error },
      { config: { useColors: false } }
    )

    expect(lines[1]).toContain('C:\\app\\src\\pay.ts:42:11')
  })

  test('makes a frame under the working directory relative, with either separator', () => {
    const cwd = process.cwd()
    const unix = new Error('x')
    unix.stack = `Error: x\n    at pay (${cwd}/src/pay.ts:1:2)`
    const windows = new Error('x')
    windows.stack = `Error: x\n    at pay (${cwd}\\src\\pay.ts:1:2)`

    const options = { config: { useColors: false } }
    const unixLines = buildContextTreeLines('ERROR', { error: unix }, options)
    const windowsLines = buildContextTreeLines(
      'ERROR',
      { error: windows },
      options
    )

    expect(unixLines[1]).toContain('error.at  src/pay.ts:1:2')
    expect(windowsLines[1]).toContain('error.at  src\\pay.ts:1:2')
  })

  test('adds error.at for a WARNING record', () => {
    const lines = buildContextTreeLines(
      'WARNING',
      { error: { message: 'm', stack: '    at /x/y.ts:1:2' } },
      { config: { useColors: false } }
    )

    expect(lines.length).toBe(2)
    expect(lines[1]).toContain('error.at')
    expect(lines[1]).toContain('/x/y.ts:1:2')
  })

  test('adds error.at for frames that have another indent', () => {
    const lines = buildContextTreeLines(
      'ERROR',
      { error: { message: 'm', stack: 'm\n\tat /x/y.ts:1:2' } },
      { config: { useColors: false } }
    )

    expect(lines[1]).toContain('error.at  /x/y.ts:1:2')
  })

  test.each([
    ['name', 2],
    ['stack', 1]
  ])('an error whose %s cannot be read gives %i lines', (key, count) => {
    const error = Object.defineProperty(new Error('nope'), key, {
      get: () => {
        throw new Error('unreadable')
      }
    })

    const lines = buildContextTreeLines(
      'ERROR',
      { error },
      { config: { useColors: false } }
    )

    expect(lines).toHaveLength(count)
    expect(lines[0]).toContain('nope')
  })

  test('expands nested context when contextDepth > 1', () => {
    const lines = buildContextTreeLines(
      'INFO',
      { context: { user: { id: 7, name: 'a' } } },
      { config: { contextDepth: 2, useColors: false } }
    )

    expect(lines.some(l => l.includes('user.id'))).toBe(true)
    expect(lines.some(l => l.includes('user.name'))).toBe(true)
  })

  test('adds structured error fields (why, fix, link, internal) for StructuredError', () => {
    class CustomStructuredError extends Error {
      why = 'Card declined'
      fix = 'Try another card'
      link = 'https://link.com'
      internal = { code: 'NSF' }

      constructor(message: string) {
        super(message)
        this.name = 'CustomStructuredError'
      }
    }

    const lines = buildContextTreeLines(
      'ERROR',
      { error: new CustomStructuredError('Payment Failed') },
      { config: { useColors: false } }
    )

    expect(lines.length).toBe(6)
    expect(lines[0]).toContain('error')
    expect(lines[0]).toContain('Payment Failed')
    expect(lines[1]).toContain('error.at')
    expect(lines[2]).toContain('error.why')
    expect(lines[2]).toContain('Card declined')
    expect(lines[3]).toContain('error.fix')
    expect(lines[3]).toContain('Try another card')
    expect(lines[4]).toContain('error.link')
    expect(lines[4]).toContain('https://link.com')
    expect(lines[5]).toContain('error.internal')
    expect(lines[5]).toContain('{"code":"NSF"}')
  })
})
