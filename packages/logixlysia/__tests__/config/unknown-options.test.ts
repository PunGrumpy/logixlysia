import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { RequestOutcome } from '../../src'
import type { Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { seededRandom } from '../_helpers/seeded'

const warningsFrom = async (options: unknown): Promise<string[]> => {
  const { restore, spies } = spyConsole()
  try {
    const app = new Elysia()
      .use(logixlysia(options as Options))
      .get('/', () => 'ok')
    const responses = await Promise.all([
      app.handle(new Request('http://localhost/')),
      app.handle(new Request('http://localhost/'))
    ])
    expect(responses.map(({ status }) => status)).toEqual([200, 200])
    return spies.warn.mock.calls.map(([line]) => String(line))
  } finally {
    restore()
  }
}

const EVERY_OPTION = {
  config: {
    autoRedact: true,
    consoleFormat: 'text',
    contextDepth: 4,
    customLogFormat: '{message}',
    disableFileLogging: true,
    disableInternalLogger: false,
    disableWebSocketLogging: false,
    enrichers: [],
    fileFormat: 'json',
    flushTimeoutMs: 100,
    ip: false,
    logDirMode: 0o750,
    logErrorPayload: false,
    logFileMode: 0o640,
    logFilePath: 'logs/app.log',
    logFilter: {
      accessLine: { exclude: ['/a'], include: ['/**'] },
      exclude: ['/b'],
      include: ['/**'],
      level: ['INFO']
    },
    logQueryParams: false,
    logRotation: {
      compress: true,
      compression: 'gzip',
      interval: '1d',
      maxFiles: 3,
      maxSize: '10m'
    },
    onError: () => {},
    pino: { level: 'info', prettyPrint: false },
    redactKeys: ['ssn'],
    redactPatterns: [/x-\d+/u],
    requestId: { enabled: true, generator: () => 'id', header: 'x-id' },
    sampling: {
      head: { INFO: 100 },
      maxBufferedPerRequest: 10,
      tail: { durationMs: 10, keep: () => true, paths: ['/a'], status: 500 }
    },
    service: 'api',
    showContextTree: true,
    showStartupMessage: false,
    slowThreshold: 10,
    startupMessageFormat: 'simple',
    timestamp: { translateTime: 'HH:MM:ss' },
    transports: [{ log: () => {}, name: 'my own field' }],
    useAsyncLocalStorage: false,
    useColors: false,
    useTransportsOnly: false,
    verySlowThreshold: 20,
    waitUntil: () => {}
  },
  preset: 'dev'
}

const pathsOf = (options: object, prefix = ''): string[] =>
  Object.entries(options).flatMap(([name, value]) => {
    const path = `${prefix}${name}`
    const isPlain = Object.getPrototypeOf(value) === Object.prototype
    return isPlain && !['config.pino', 'config.sampling.head'].includes(path)
      ? [path, ...pathsOf(value, `${path}.`)]
      : [path]
  })

const optionAt = (path: string, value: unknown): object => {
  let options = value
  for (const name of path.split('.').toReversed()) {
    options = { [name]: options }
  }
  return options as object
}

const LETTERS = [...'abcdefghijklmnopqrstuvwxyz']

const misspell = (name: string, seed: number): string => {
  const { pick, upTo } = seededRandom(seed)
  const at = 1 + upTo(name.length - 1)
  const letter = name[at] as string
  const other = pick(LETTERS.filter(entry => entry !== letter.toLowerCase()))
  const swapped =
    letter === letter.toLowerCase()
      ? letter.toUpperCase()
      : letter.toLowerCase()
  const slip = pick([letter + letter, '', other, swapped])
  return name.slice(0, at) + slip + name.slice(at + 1)
}

describe('an option the logger does not know', () => {
  test('is named once at startup with the place it belongs', async () => {
    expect(await warningsFrom({ autoRedact: true, preset: 'json' })).toEqual([
      'logixlysia: unknown option "autoRedact" has no effect; did you mean "config.autoRedact"?'
    ])
  })

  test('is named with the option it was meant to be', async () => {
    expect(
      await warningsFrom({ config: { autoRedacted: true, service: 'api' } })
    ).toEqual([
      'logixlysia: unknown option "config.autoRedacted" has no effect; did you mean "config.autoRedact"?'
    ])
  })

  test('is named with the options there are when it resembles none', async () => {
    expect(
      await warningsFrom({ config: { requestId: { colour: 'red' } } })
    ).toEqual([
      'logixlysia: unknown option "config.requestId.colour" has no effect; use one of enabled, generator, header'
    ])
  })

  test('gets a warning for each name', async () => {
    const warnings = await warningsFrom({
      config: { maxSize: '1m', preset: 'prod' }
    })
    expect(warnings).toEqual([
      'logixlysia: unknown option "config.maxSize" has no effect; did you mean "config.logRotation.maxSize"?',
      'logixlysia: unknown option "config.preset" has no effect; did you mean "preset"?'
    ])
  })

  test('warns for no documented option', async () => {
    expect(await warningsFrom(EVERY_OPTION)).toEqual([])
  })

  test('leads a misspelled name back to the documented one', () => {
    const { restore, spies } = spyConsole(['warn'])
    try {
      for (const [index, path] of pathsOf(EVERY_OPTION).entries()) {
        const parent = path.slice(0, path.lastIndexOf('.') + 1)
        const name = path.slice(parent.length)
        for (let seed = 0; seed < 8; seed += 1) {
          const typo = `${parent}${misspell(name, index + seed)}`
          spies.warn.mockClear()
          logixlysia(optionAt(typo, undefined) as Options)
          const warnings = spies.warn.mock.calls.map(([line]) => String(line))
          expect(warnings).toEqual([
            expect.stringContaining(`unknown option "${typo}" has no effect`)
          ])
          expect(warnings[0]).toMatch(new RegExp(`${name}\\b.*$`, 'u'))
        }
      }
    } finally {
      restore()
    }
  })
})

describe('a field that a method of the options reads', () => {
  class Rules {
    count = 0
    threshold = 0
    generator() {
      this.count += 1
      return `req-${this.count}`
    }
    keep({ durationMs }: RequestOutcome) {
      return durationMs > this.threshold
    }
  }
  const counting = {
    count: 0,
    generator() {
      this.count += 1
      return `req-${this.count}`
    }
  }
  const slow = {
    keep({ durationMs }: RequestOutcome) {
      return durationMs > this.threshold
    },
    threshold: 0
  }

  test.each([
    ['an instance of a class', new Rules(), new Rules()],
    ['an object literal', counting, slow]
  ])('is no unknown option: %s', async (_, requestId, tail) => {
    const sampling = { head: { INFO: 0 }, tail }
    expect(await warningsFrom({ config: { requestId, sampling } })).toEqual([])
  })

  test('hides no misspelled option beside the method', async () => {
    const requestId = { ...counting, heder: 'x-id' }
    expect(await warningsFrom({ config: { requestId } })).toEqual([
      'logixlysia: unknown option "config.requestId.heder" has no effect; did you mean "config.requestId.header"?'
    ])
  })
})

describe('options that are not an object', () => {
  test.each([
    ['prod', 'string'],
    [1, 'number'],
    [true, 'boolean'],
    [[], 'array'],
    [null, 'null']
  ])('rejects %p in place of the options', (options, type) => {
    expect(() => logixlysia(options as never)).toThrow(
      new TypeError(
        `logixlysia: invalid options — must be an object, got ${type}`
      )
    )
  })

  test.each([
    ['prod', 'string'],
    [1, 'number'],
    [true, 'boolean'],
    [[], 'array']
  ])('rejects %p in place of config', (config, type) => {
    for (const preset of [undefined, 'prod'] as const) {
      expect(() => logixlysia({ config: config as never, preset })).toThrow(
        new TypeError(
          `logixlysia: invalid options — config must be an object, got ${type}`
        )
      )
    }
  })

  // What `process.env.LOGS && { … }` or `Number(process.env.LOGS) && { … }` gives.
  const unset = [undefined, false, 0, Number.NaN, '']

  test.each(unset)('starts with options %p as without them', async options => {
    expect(await warningsFrom(options)).toEqual([])
  })

  test.each([...unset, null])(
    'starts with config %p as without one',
    async config => {
      expect(await warningsFrom({ config })).toEqual([])
    }
  )
})
