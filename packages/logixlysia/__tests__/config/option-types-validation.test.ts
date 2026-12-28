import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { resolveOptions } from '../../src/config/resolve-options'
import type { Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'

const expectTypeError = (options: Options, message: string): void => {
  const create = () => logixlysia(options)
  expect(create).toThrow(TypeError)
  expect(create).toThrow(message)
}

const expectRangeError = (options: Options, message: string): void => {
  const create = () => logixlysia(options)
  expect(create).toThrow(RangeError)
  expect(create).toThrow(message)
}

const BOOLEAN_OPTIONS = [
  'disableFileLogging',
  'disableInternalLogger',
  'disableWebSocketLogging',
  'ip',
  'logErrorPayload',
  'logQueryParams',
  'showContextTree',
  'showStartupMessage',
  'useColors',
  'useTransportsOnly'
] as const

const withBoolean = (
  option: (typeof BOOLEAN_OPTIONS)[number],
  value: unknown
): Options => ({
  config: {
    [option]: value as never,
    ...(option === 'useTransportsOnly'
      ? { transports: [{ log: () => {} }] }
      : {})
  }
})

/** `{ sampling: { head: value } }` for `sampling.head`. */
const optionsWith = (path: string, value: unknown): Options => {
  let config = value
  for (const key of path.split('.').toReversed()) {
    config = { [key]: config }
  }
  return { config: config as Options['config'] }
}

const NESTED_RULES = {
  'logFilter.accessLine':
    'logFilter config — logFilter.accessLine must be an object',
  logRotation: 'logRotation config — must be an object',
  'logRotation.compress':
    'logRotation config — logRotation.compress must be a boolean',
  'logRotation.interval':
    'logRotation config — logRotation.interval must be a string',
  'logRotation.maxFiles':
    'logRotation config — logRotation.maxFiles must be a number or a string',
  'logRotation.maxSize':
    'logRotation config — logRotation.maxSize must be a number or a string',
  sampling: 'sampling config — must be an object',
  'sampling.head': 'sampling config — sampling.head must be an object',
  'sampling.tail': 'sampling config — sampling.tail must be an object'
}

/** Options whose `false` can only mean off. */
const OFF_WHEN_FALSE = [
  'logRotation',
  'sampling',
  'sampling.head',
  'sampling.tail'
]

const VALUES: [type: string, value: unknown][] = [
  ['array', []],
  ['array', ['/health']],
  ['bigint', 1n],
  ['boolean', false],
  ['boolean', true],
  ['function', () => {}],
  ['number', 0],
  ['number', 500],
  ['object', {}],
  ['string', ''],
  ['string', 'true'],
  ['symbol', Symbol('x')]
]

const MODE_MESSAGE =
  'must be an integer from 0 to 0o7777 or a string of octal digits'

describe('option types checked when the plugin is created', () => {
  test.each([
    ['true', 'string'],
    [1, 'number']
  ])('rejects autoRedact %p', (value, type) => {
    expectTypeError(
      { config: { autoRedact: value as never } },
      `logixlysia: invalid autoRedact config — must be a boolean, got ${type}`
    )
  })

  test.each([
    ['false', 'string'],
    [0, 'number']
  ])('rejects useAsyncLocalStorage %p', (value, type) => {
    expectTypeError(
      { config: { useAsyncLocalStorage: value as never } },
      `logixlysia: invalid useAsyncLocalStorage config — must be a boolean, got ${type}`
    )
  })

  test.each([
    ['log', 'string'],
    [{}, 'object']
  ])('rejects onError %p', (value, type) => {
    expectTypeError(
      { config: { onError: value as never } },
      `logixlysia: invalid onError config — must be a function, got ${type}`
    )
  })

  test.each([
    [42, 'number'],
    [{}, 'object']
  ])('rejects logFilePath %p', (value, type) => {
    expectTypeError(
      { config: { logFilePath: value as never } },
      `logixlysia: invalid logFilePath config — must be a string, got ${type}`
    )
  })

  test('rejects a string autoRedact when a preset is used', () => {
    expectTypeError(
      { config: { autoRedact: 'true' as never }, preset: 'prod' },
      'logixlysia: invalid autoRedact config — must be a boolean, got string'
    )
  })

  test.each(Object.entries(NESTED_RULES))(
    'rejects every %s of another type',
    (path, rule) => {
      const isOff = (value: unknown): boolean =>
        value === false && OFF_WHEN_FALSE.includes(path)
      const wrong = VALUES.filter(
        ([type, value]) => !(rule.includes(type) || isOff(value))
      )
      for (const [type, value] of wrong) {
        expectTypeError(
          optionsWith(path, value),
          `logixlysia: invalid ${rule}, got ${type}`
        )
      }
    }
  )

  test.each([
    { logRotation: { maxSize: '1024' } },
    { logRotation: { compress: true, maxFiles: 3, maxSize: 1024 } },
    { logRotation: { compress: false, interval: '1d', maxFiles: '7d' } },
    { logFilter: { accessLine: {} }, logRotation: {}, sampling: {} },
    { sampling: { head: { INFO: 0 }, tail: { status: 500 } } },
    { sampling: { head: Object.create(null), tail: Object.create({}) } }
  ])('accepts %j', config => {
    expect(() => logixlysia({ config })).not.toThrow()
  })

  test.each([
    'logFilter.accessLine',
    'logRotation.compress',
    'sampling.head',
    'sampling.tail'
  ])('treats %s: null as unset', path => {
    expect(() => logixlysia(optionsWith(path, null))).not.toThrow()
  })

  // `sampling.tail.paths` is one name, and an error calls it `tail.paths`.
  test.each([
    'logFilter.accessLine.exclude',
    'logFilter.include',
    'logFilter.level',
    'logRotation.interval',
    'logRotation.maxFiles',
    'logRotation.maxSize',
    'requestId.enabled',
    'requestId.generator',
    'requestId.header',
    'sampling.head.INFO',
    'sampling.maxBufferedPerRequest',
    'sampling.tail.durationMs',
    'sampling.tail.keep',
    'sampling.tail.paths',
    'sampling.tail.status',
    'timestamp.translateTime'
  ])('names the option for %s: null', path => {
    const name = path.slice(path.indexOf('.') + 1)
    expect(() => logixlysia(optionsWith(path, null))).toThrow(
      new RegExp(`^logixlysia: invalid .* — .*${name} must be `, 'u')
    )
  })

  test.each(['DEBUG', 'INFO', 'WARNING', 'ERROR'] as const)(
    'logs every line with sampling.head.%s left undefined',
    async unset => {
      const levels: string[] = []
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              sampling: { head: { [unset]: undefined } },
              showStartupMessage: false,
              transports: [
                {
                  log: level => {
                    levels.push(level)
                  }
                }
              ],
              useTransportsOnly: true
            }
          })
        )
        .get('/', ({ log }) => {
          log.debug('one')
          log.info('two')
          log.warn('three')
          log.error('four')
          return 'ok'
        })
      await app.handle(new Request('http://localhost/'))

      // The last is the request's own line.
      expect(levels).toEqual(['DEBUG', 'INFO', 'WARNING', 'ERROR', 'INFO'])
    }
  )

  // What `isProd && { … }` gives outside production.
  test.each(OFF_WHEN_FALSE)('treats %s: false as off', async path => {
    const { restore, spies } = spyConsole(['info'])
    try {
      const app = new Elysia()
        .use(logixlysia(optionsWith(path, false)))
        .get('/', () => 'ok')
      const response = await app.handle(new Request('http://localhost/'))
      expect(await response.text()).toBe('ok')
      expect(spies.info).toHaveBeenCalledTimes(1)
    } finally {
      restore()
    }
  })

  test.each([
    ['yes', 'string'],
    [5, 'number'],
    [[], 'array']
  ])('rejects timestamp %p', (value, type) => {
    expect(() => logixlysia({ config: { timestamp: value as never } })).toThrow(
      `logixlysia: invalid formatting config — timestamp must be an object, got ${type}`
    )
  })

  test('rejects a timestamp.translateTime that is not a string', () => {
    expect(() =>
      logixlysia({ config: { timestamp: { translateTime: true as never } } })
    ).toThrow(
      'logixlysia: invalid formatting config — timestamp.translateTime must be a string, got boolean'
    )
  })

  test('accepts a timestamp pattern and no timestamp at all', () => {
    expect(() =>
      logixlysia({ config: { timestamp: { translateTime: 'HH:MM:ss' } } })
    ).not.toThrow()
    expect(() => logixlysia({ config: { timestamp: {} } })).not.toThrow()
    expect(() => logixlysia({ config: {} })).not.toThrow()
  })

  test('accepts valid values', () => {
    expect(() =>
      logixlysia({
        config: {
          autoRedact: false,
          logFilePath: 'logs/app.log',
          onError: () => {},
          useAsyncLocalStorage: false
        }
      })
    ).not.toThrow()
    expect(() =>
      logixlysia({ config: { autoRedact: true, useAsyncLocalStorage: true } })
    ).not.toThrow()
  })

  test('accepts the four options left undefined', () => {
    expect(() =>
      logixlysia({
        config: {
          autoRedact: undefined,
          logFilePath: undefined,
          onError: undefined,
          useAsyncLocalStorage: undefined
        }
      })
    ).not.toThrow()
  })

  test.each(['dev', 'json', 'prod'] as const)('accepts preset %p', preset => {
    expect(() => logixlysia({ preset })).not.toThrow()
  })

  test.each(BOOLEAN_OPTIONS)('rejects the string "false" for %s', option => {
    expectTypeError(
      withBoolean(option, 'false'),
      `logixlysia: invalid ${option} config — must be a boolean, got string`
    )
  })

  test.each([
    'autoRedact',
    'contextDepth',
    'disableFileLogging',
    'disableInternalLogger',
    'disableWebSocketLogging',
    'ip',
    'logDirMode',
    'logErrorPayload',
    'logFileMode',
    'logFilePath',
    'logQueryParams',
    'onError',
    'service',
    'showContextTree',
    'showStartupMessage',
    'startupMessageFormat',
    'useAsyncLocalStorage',
    'useColors',
    'useTransportsOnly'
  ] as const)('treats %s: null as unset and still logs', async option => {
    const { restore, spies } = spyConsole()
    try {
      const app = new Elysia()
        .use(logixlysia({ config: { [option]: null as never } }))
        .get('/null', () => 'ok')

      const res = await app.handle(new Request('http://localhost/null'))

      expect(res.status).toBe(200)
      const lines = Object.values(spies).flatMap(spy =>
        spy.mock.calls.map(call => String(call[0]))
      )
      expect(lines.some(line => line.includes('/null'))).toBe(true)
    } finally {
      restore()
    }
  })

  test('rejects a service that is not a string', () => {
    expectTypeError(
      { config: { service: 123 as never } },
      'logixlysia: invalid service config — must be a string, got number'
    )
  })

  test('rejects a startupMessageFormat that is not a known format', () => {
    expectRangeError(
      { config: { startupMessageFormat: 'big' as never } },
      `logixlysia: invalid startupMessageFormat config — must be 'simple' or 'banner', got "big"`
    )
    expectTypeError(
      { config: { startupMessageFormat: 1 as never } },
      `logixlysia: invalid startupMessageFormat config — must be 'simple' or 'banner', got number`
    )
  })

  test('rejects a contextDepth that is not a number', () => {
    expectTypeError(
      { config: { contextDepth: '3' as never } },
      'logixlysia: invalid contextDepth config — must be a non-negative integer or Infinity, got string'
    )
  })

  test.each([
    [-1, '-1'],
    [1.5, '1.5'],
    [Number.NaN, 'NaN'],
    [Number.NEGATIVE_INFINITY, '-Infinity']
  ])('rejects contextDepth %p', (value, shown) => {
    expectRangeError(
      { config: { contextDepth: value } },
      `logixlysia: invalid contextDepth config — must be a non-negative integer or Infinity, got ${shown}`
    )
  })

  test.each(['logFileMode', 'logDirMode'] as const)(
    'rejects a boolean %s',
    option => {
      expectTypeError(
        { config: { [option]: true as never } },
        `logixlysia: invalid ${option} config — ${MODE_MESSAGE}, got boolean`
      )
    }
  )

  test.each([
    ['logFileMode', -1, '-1'],
    ['logFileMode', 0o1_0000, '4096'],
    ['logFileMode', 1.5, '1.5'],
    ['logFileMode', '0o600', '"0o600"'],
    ['logFileMode', 'rw', '"rw"'],
    ['logFileMode', '08', '"08"'],
    ['logDirMode', -1, '-1'],
    ['logDirMode', 0o1_0000, '4096'],
    ['logDirMode', 1.5, '1.5'],
    ['logDirMode', '0o600', '"0o600"'],
    ['logDirMode', 'rw', '"rw"'],
    ['logDirMode', '08', '"08"']
  ] as const)('rejects %s %p', (option, value, shown) => {
    expectRangeError(
      { config: { [option]: value as never } },
      `logixlysia: invalid ${option} config — ${MODE_MESSAGE}, got ${shown}`
    )
  })

  test.each([
    [null, 'null'],
    ['yes', 'string'],
    [[], 'array']
  ])('rejects requestId %p', (value, type) => {
    expectTypeError(
      { config: { requestId: value as never } },
      `logixlysia: invalid requestId config — must be a boolean or an object, got ${type}`
    )
  })

  test('rejects a requestId.enabled that is not a boolean', () => {
    expectTypeError(
      { config: { requestId: { enabled: 'false' as never } } },
      'logixlysia: invalid requestId config — enabled must be a boolean, got string'
    )
  })

  test.each(BOOLEAN_OPTIONS)('accepts true and false for %s', option => {
    expect(() => logixlysia(withBoolean(option, true))).not.toThrow()
    expect(() => logixlysia(withBoolean(option, false))).not.toThrow()
  })

  test('accepts an empty service and the simple startup format', () => {
    expect(() =>
      logixlysia({ config: { service: '', startupMessageFormat: 'simple' } })
    ).not.toThrow()
  })

  test.each([0, 2, 8, 12, Number.POSITIVE_INFINITY])(
    'accepts contextDepth %p',
    contextDepth => {
      expect(() => logixlysia({ config: { contextDepth } })).not.toThrow()
    }
  )

  test('accepts numeric file and directory modes', () => {
    expect(() =>
      logixlysia({ config: { logDirMode: 0o750, logFileMode: 0o640 } })
    ).not.toThrow()
  })

  test.each([true, false, {}, { enabled: false }])(
    'accepts requestId %p',
    requestId => {
      expect(() => logixlysia({ config: { requestId } })).not.toThrow()
    }
  )

  test('accepts every newly checked option left undefined', () => {
    expect(() =>
      logixlysia({
        config: {
          contextDepth: undefined,
          disableFileLogging: undefined,
          disableInternalLogger: undefined,
          disableWebSocketLogging: undefined,
          ip: undefined,
          logDirMode: undefined,
          logErrorPayload: undefined,
          logFileMode: undefined,
          logQueryParams: undefined,
          requestId: undefined,
          service: undefined,
          showContextTree: undefined,
          showStartupMessage: undefined,
          startupMessageFormat: undefined,
          useColors: undefined,
          useTransportsOnly: undefined
        }
      })
    ).not.toThrow()
  })

  test('reads a string file or directory mode as octal', () => {
    const { config } = resolveOptions({
      config: { logDirMode: '750' as never, logFileMode: '0640' as never }
    })
    expect(config?.logFileMode).toBe(0o640)
    expect(config?.logDirMode).toBe(0o750)
  })

  test.each(['00600', '000640'])(
    'reads %p with extra leading zeros as octal',
    mode => {
      const { config } = resolveOptions({
        config: { logDirMode: mode as never, logFileMode: mode as never }
      })
      const expected = Number.parseInt(mode, 8)
      expect(config?.logFileMode).toBe(expected)
      expect(config?.logDirMode).toBe(expected)
    }
  )

  test('rejects logQueryParams read as the string "false" from the environment', () => {
    expectTypeError(
      { config: { logQueryParams: 'false' as never } },
      'logixlysia: invalid logQueryParams config — must be a boolean, got string'
    )
  })
})
