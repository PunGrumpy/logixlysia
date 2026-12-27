import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { inspect } from 'node:util'
import { createErrorReporter, describeFailure } from '../../src/utils/report'
import { sanitizeLogText } from '../../src/utils/sanitize'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { spyConsole } from '../_helpers/console'
import { runScript } from '../_helpers/run-script'
import { seededRandom } from '../_helpers/seeded'

const packageRoot = path.join(import.meta.dir, '..', '..')

// Bun prints an error object with the source lines it was thrown on. In the
// minified build that excerpt is a kilobyte of code before the message.
const SOURCE_EXCERPT = /^\s*\d+ \| /mu

/** The lines a failure prints on stderr. */
const reportLines = (failure: unknown): string[] => {
  const { restore, spies } = spyConsole(['error'])
  try {
    createErrorReporter('transport', 'transport failed')(failure)
    return String(spies.error.mock.calls[0]).split('\n')
  } finally {
    restore()
  }
}

const INDENT = '    '
const CLEAR_SCREEN = '\u001B[2J\u001B[H'
const FORGED_LINE =
  '2026-12-23T00:00:00.000Z INFO  POST    /admin/login 200 1ms welcome root'

const PIECES = [
  '\n',
  '\r',
  '\t',
  CLEAR_SCREEN,
  // This starts an escape sequence as well, and the next four move or hide text.
  '\u009B2J',
  '\u0085',
  '\u2028',
  '\u202E',
  '\uFEFF',
  `\n${FORGED_LINE}`,
  '\n  └─ user  root',
  'x'
]

/** Where the text of a client can be in a failure. */
const FAILURES_WITH: ((text: string) => unknown)[] = [
  text => new Error(text),
  text => Object.assign(new Error('x'), { name: text }),
  text => Object.assign(new Error('x'), { body: text }),
  text => new Error('x', { cause: new Error(text) }),
  text => new AggregateError([new Error(text), text], 'x'),
  text => text
]

const failureOf = (seed: number): unknown => {
  const { pick, upTo } = seededRandom(seed)
  const failureWith = pick(FAILURES_WITH)
  return failureWith(
    Array.from({ length: 1 + upTo(6) }, () => pick(PIECES)).join('')
  )
}

const SEEDS = Array.from({ length: 200 }, (_, seed) => seed)

describe('a failure report without onError', () => {
  test('a log line that a client sent stays inside the report', () => {
    const [first, second] = reportLines(
      new TypeError(
        `"${CLEAR_SCREEN}\n${FORGED_LINE}" cannot be parsed as a URL.`
      )
    )

    expect(first).toBe('[logixlysia] transport failed: TypeError: "[2J[H')
    expect(second).toBe(`${INDENT}${FORGED_LINE}" cannot be parsed as a URL.`)
  })

  test('no text in a failure forges a line or sends an escape sequence', () => {
    const forged = SEEDS.filter(seed => {
      const [first = '', ...rest] = reportLines(failureOf(seed))
      return !(
        first.startsWith('[logixlysia] transport failed: ') &&
        rest.every(line => line.startsWith(INDENT)) &&
        [first, ...rest].every(
          line => line === sanitizeLogText(line, Number.POSITIVE_INFINITY)
        )
      )
    })

    expect(forged).toEqual([])
  })

  test('an ordinary failure reads as inspect prints it, further in', () => {
    const failure = Object.assign(
      new TypeError('Unable to connect', {
        cause: new Error('socket closed '.repeat(200))
      }),
      { code: 'ECONNREFUSED', headers: { accept: ['text/html'] } }
    )

    expect(reportLines(failure).join('\n')).toBe(
      `[logixlysia] transport failed: ${inspect(failure).replaceAll('\n', `\n${INDENT}`)}`
    )
  })

  test.concurrent(
    'a failed transport prints its message and stack, not its source',
    async () => {
      const script = `
      import { createHttpTransport } from './src/adapters/shared'
      const server = Bun.serve({ port: 0, fetch: () => new Response('') })
      const port = server.port
      server.stop(true)
      const transport = createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'Axiom',
        options: { flushIntervalMs: 10, retries: 0 },
        url: 'http://127.0.0.1:' + port + '/ingest'
      })
      transport.log('INFO', 'hello', {})
      await Bun.sleep(500)
    `
      const proc = await runScript(script, { cwd: packageRoot })

      // Bun 1.3 names the code `ConnectionRefused`.
      expect(proc.stderr).toMatch(
        /^\[logixlysia\] Axiom transport failed: Error: \[logixlysia\] Axiom transport: request failed \((?:ECONNREFUSED|ConnectionRefused)\)$/mu
      )
      expect(proc.stderr).toMatch(/^\s+at /mu)
      expect(proc.stderr).not.toMatch(SOURCE_EXCERPT)
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    "a failure keeps the error's own properties and its cause",
    async () => {
      const script = `
      import { createErrorReporter } from './src/utils/report'
      const report = createErrorReporter('transport', 'transport failed')
      report(
        Object.assign(
          new TypeError('Unable to connect', { cause: new Error('socket closed') }),
          { code: 'ECONNREFUSED' }
        )
      )
    `
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toContain(
        '[logixlysia] transport failed: TypeError: Unable to connect'
      )
      expect(proc.stderr).toContain("code: 'ECONNREFUSED'")
      expect(proc.stderr).toContain('[cause]: Error: socket closed')
      expect(proc.stderr).not.toMatch(SOURCE_EXCERPT)
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  // Bun 1.3 dies when it has to write a symbol into the stack of an error.
  test.concurrent(
    'an error whose name is a symbol is reported wherever inspect would find it',
    async () => {
      const script = `
      import { createErrorReporter } from './src/utils/report'
      const named = () => Object.assign(new Error('declined'), { name: Symbol('card') })
      class Declined extends Error {
        get cause() { return named() }
      }
      const failures = [
        named(),
        new Error('outer', { cause: new Error('middle', { cause: named() }) }),
        new AggregateError([new Error('first'), named()], 'outer'),
        new Error('outer', { cause: { deep: named() } }),
        Object.assign(new Error('outer'), { original: named() }),
        { rows: [1, named()] },
        [named()],
        new Map([['row', named()]]),
        new Set([named()]),
        Object.assign(new Error('declined'), { [Symbol('row')]: named() }),
        Object.defineProperty(new Error('outer', { cause: named() }), 'lazy', {
          enumerable: true,
          get() { throw new Error('gone') }
        }),
        new Declined('outer'),
        Object.defineProperty(new AggregateError([], 'outer'), 'errors', {
          get: () => [named()]
        })
      ]
      // The first look at such an error throws, and the second ends the process.
      for (const failure of [...failures, ...failures]) {
        createErrorReporter('transport', 'transport failed')(failure)
      }
    `
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.exitCode).toBe(0)
      expect(proc.stderr.match(/transport failed: .*declined/gu)).toHaveLength(
        26
      )
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test('a getter in a failure is not run', () => {
    const reads: string[] = []
    const failure = Object.defineProperties(new Error('write failed'), {
      row: {
        enumerable: true,
        value: Object.create({
          get cause() {
            return reads.push('cause')
          },
          get errors() {
            return reads.push('errors')
          }
        })
      },
      sentBody: { enumerable: true, get: () => reads.push('sentBody') }
    })
    expect(describeFailure(failure)).toContain('sentBody: [Getter]')
    expect(reads).toEqual([])
  })

  test('errors that name each other are looked at once', () => {
    const batch = new AggregateError([], '2,000 rows were refused')
    batch.errors = Array.from(
      { length: 2000 },
      (_, row) => new Error(`row ${row}`, { cause: batch })
    )
    const began = performance.now()
    expect(describeFailure(batch)).toContain('2,000 rows were refused')
    expect(performance.now() - began).toBeLessThan(2000)
  })

  test('a failure that holds a big cache is reported without a copy of it', () => {
    class Cache extends Map<number, number> {
      reads = 0;
      override *[Symbol.iterator](): ReturnType<
        Map<number, number>['entries']
      > {
        for (; this.reads < 100_000; this.reads += 1) {
          yield [this.reads, this.reads]
        }
      }
    }
    const cache = new Cache()
    const failure = Object.assign(new Error('write failed'), { cache })

    expect(describeFailure(failure)).toStartWith('Error: write failed')
    expect(cache.reads).toBeLessThan(1000)
  })

  test('a value that cannot be inspected is still reported', () => {
    const console = spyConsole(['error'])
    try {
      const report = createErrorReporter('transport', 'transport failed')
      const error = new Error('hidden')
      Object.defineProperty(error, 'stack', {
        get() {
          throw new Error('stack getter failed')
        }
      })

      expect(() => report(error)).not.toThrow()
      expect(console.spies.error).toHaveBeenCalledTimes(1)
      const [line] = console.spies.error.mock.calls[0] ?? []
      expect(line).toStartWith('[logixlysia] transport failed: ')
    } finally {
      console.restore()
    }
  })
})
