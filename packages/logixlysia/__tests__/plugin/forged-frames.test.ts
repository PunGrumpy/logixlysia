import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createSentryTransport } from '../../src/sentry'
import { frameLines } from '../../src/utils/stack'
import { spyConsole } from '../_helpers/console'
import { seededRandom } from '../_helpers/seeded'
import { stubFetch } from '../adapters/helpers'

const AT_LINE = /^ {2}[├└]─ +(?:error\.)?at /u

interface Located {
  /** The lines of the console tree that say where the error and those under it were thrown. */
  at: string[]
  /** The frames of the Sentry issue. */
  frames: unknown[]
}

/** Throws each error in a request of its own. */
const locate = async (
  errors: Error[],
  autoRedact = false
): Promise<Located[]> => {
  const sentry = createSentryTransport({
    dsn: 'https://key@sentry.invalid/1',
    issues: true
  })
  let thrown: Error | undefined
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          autoRedact,
          showStartupMessage: false,
          transports: [sentry],
          useColors: false
        }
      })
    )
    .get('/', () => {
      throw thrown
    })
  const { restore, spies } = spyConsole(['error'])
  const stub = stubFetch()
  try {
    return await Array.fromAsync(errors, async error => {
      thrown = error
      spies.error.mockClear()
      stub.calls.length = 0
      await app.handle(new Request('http://localhost/'))
      await sentry.flush()
      const issue = stub.calls
        .map(({ body }) => JSON.parse(body.split('\n')[2] ?? '{}'))
        .find(payload => 'exception' in payload)
      return {
        at: String(spies.error.mock.calls[0])
          .split('\n')
          .filter(line => AT_LINE.test(line)),
        frames: issue.exception.values[0].stacktrace.frames
      }
    })
  } finally {
    stub.restore()
    restore()
  }
}

const PIECES = [
  '\n',
  '\r\n',
  '    ',
  'x',
  ': ',
  // Masked at the start of a message, but not after the name in the stack.
  'password=$1&',
  '\nat /forged/a.ts:1:1',
  '\n    at /forged/b.ts:2:2',
  '\n    at forged (/forged/c.ts:3:3)',
  '\n    at forged (/app/node_modules/forged.js:4:4)',
  '    at /forged/d.ts:5:5',
  // Sentry gets 50 frames at most, so these leave no room for a real one.
  '\n    at /forged/e.ts:6:6'.repeat(50)
]

// Its stack starts with `Error`, and its record is named after the class.
const Refused = class extends Error {}

/** Where the text of a client can be in an error. */
const ERRORS_WITH: ((text: string) => Error)[] = [
  text => new Error(text),
  text => new Refused(text),
  text => Object.assign(new Error('x'), { name: text }),
  text => Object.assign(new Error(text), { name: '' }),
  text => Object.assign(new Error('x'), { message: '', name: text }),
  text => new Error('x', { cause: new Error(text) }),
  text =>
    new Error('x', { cause: Object.assign(new Error('x'), { name: text }) }),
  text => new AggregateError([new Error(text), text], 'x'),
  text =>
    Object.assign(new AggregateError([new Error(text)], 'x'), { message: '' })
]

/** An error with a random text, and one with a harmless text from the same place in the code. */
const pairOf = (seed: number): Error[] => {
  const { pick, upTo } = seededRandom(seed)
  const errorWith = pick(ERRORS_WITH)
  const text = Array.from({ length: 1 + upTo(4) }, () => pick(PIECES)).join('')
  const pair: Error[] = []
  // Not with `map()`, a frame that Bun names differently once it is compiled.
  for (const part of [text, 'harmless']) {
    pair.push(errorWith(part))
  }
  return pair
}

const SEEDS = Array.from({ length: 100 }, (_, seed) => seed)

test.each([false, true])(
  'a line of an error text is never a stack frame, with autoRedact %p',
  async autoRedact => {
    const located = await locate(SEEDS.flatMap(pairOf), autoRedact)
    const forged = SEEDS.filter(
      seed => !Bun.deepEquals(located[2 * seed], located[2 * seed + 1])
    )
    expect(forged).toEqual([])
    expect(located[0]?.at[0]).toContain('forged-frames.test.ts:')
  }
)

test('a line that holds the name of a masked value is no stack frame', async () => {
  const errors: Error[] = []
  for (const text of [
    '{"\n    at x_password":"y (/forged/a.ts:1:1)',
    'harmless'
  ]) {
    errors.push(new Error(text))
  }
  const [located, harmless] = await locate(errors, true)
  expect(located).toEqual(harmless as Located)
})

const AT = 'x\nat /forged/a.ts:1:1'
// Indented as the runtime does. Once a message has lost such a line, or quotes
// the whole stack, nothing tells it from a frame.
const FRAME = 'x\n    at /forged/a.ts:1:1'
// In the stack the first line stands behind the name of the error.
const FRAMES = '    at /forged/a.ts:1:1\n    at /forged/b.ts:2:2'

test.each<[string, string[], (error: Error) => string]>([
  ['another text', [AT], () => 'harmless'],
  [
    'one with a prefix',
    [AT, FRAME, FRAMES],
    ({ message }) => `Not saved: ${message}`
  ],
  [
    'one with a line before it',
    [AT, FRAME, FRAMES],
    ({ message }) => `Not saved:\n${message}`
  ],
  [
    'one with a suffix',
    [AT, FRAME, FRAMES],
    ({ message }) => `${message} (order 7)`
  ],
  [
    'the same text twice',
    [AT, FRAME, FRAMES],
    ({ message }) => `${message}: ${message}`
  ],
  [
    'one with the stack of a cause',
    [AT, FRAME, FRAMES],
    ({ message }) => `${message}: ${new Error('disk full').stack}`
  ],
  ['its own stack', [AT], ({ stack }) => `Not saved: ${stack}`]
])(
  'the stack of an error whose message became %s still says where it was thrown',
  async (_change, texts, messageOf) => {
    const errors = [...texts, 'harmless'].map(text => {
      const error = new Error(text)
      // The runtime writes the message into the stack when it is first read.
      expect(error.stack).toContain(text)
      error.message = messageOf(error)
      return error
    })
    const located = await locate(errors)
    const harmless = located.at(-1)
    expect(harmless?.at[0]).toContain('forged-frames.test.ts:')
    expect(located).toEqual(located.map(() => harmless as Located))
  }
)

const notSaved = (): [cause: Error, error: Error] => {
  const cause = new Error('disk full')
  const error = new Error('not saved')
  return [cause, error]
}

const twice = (): [cause: Error, error: Error] => {
  const errors: Error[] = []
  for (const text of ['disk full', 'not saved']) {
    errors.push(new Error(text))
  }
  return errors as [Error, Error]
}

test.each([
  ['made next to it', notSaved],
  ['made on the same line', twice]
])(
  'an error keeps its frames when its message quotes the stack of a cause %s',
  async (_place, make) => {
    const pair: Error[] = []
    for (const isQuoted of [false, true]) {
      const [cause, error] = make()
      expect(error.stack).toContain('not saved')
      if (isQuoted) {
        error.message += `: ${cause.stack}`
      }
      pair.push(error)
    }
    const [plain, quoted] = await locate(pair)
    expect(plain?.frames).not.toBeEmpty()
    expect(quoted).toEqual(plain as Located)
  }
)

test('an error without frames has none, whatever its message says', () => {
  const error = new Error(FRAME)
  error.stack = `Error: ${FRAME}`
  expect(frameLines(error)).toEqual([])
})

/** A search for a line in the rest of the text took seconds here. Now each takes a few ms. */
test.each([
  ['empty lines', '\n'.repeat(131_072)],
  ['lines that begin as a frame does', '\n    at'.repeat(16_384)],
  [
    'frames',
    Array.from({ length: 8192 }, (_, id) => `x\n    at ${id}\n    at ${id}`)
      .join('\n')
      .concat('\n')
  ]
])(
  'the frames of an error with 100 KB of %s are found at once',
  (_kind, text) => {
    const error = new Error(`${text}\n    at ${'a'.repeat(65_536)}`)
    expect(error.stack).toContain(text)
    const frames = frameLines(error)
    for (const message of [error.message, `Not saved: ${error.message}`]) {
      error.message = message
      const startedAt = performance.now()
      expect(frameLines(error)).toEqual(frames)
      expect(performance.now() - startedAt).toBeLessThan(500)
    }
    expect(frames[0]).toContain('forged-frames.test.ts:')
  }
)
