import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createSentryTransport } from '../../src/sentry'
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

test.each<[string, (error: Error) => string]>([
  ['another text', () => 'harmless'],
  ['one with a prefix', ({ message }) => `Not saved: ${message}`],
  ['one with a suffix', ({ message }) => `${message} (order 7)`],
  ['its own stack', ({ stack }) => `Not saved: ${stack}`]
])(
  'the stack of an error whose message became %s still says where it was thrown',
  async (_change, messageOf) => {
    const errors = ['x\nat /forged/a.ts:1:1', 'harmless'].map(text => {
      const error = new Error(text)
      // The runtime writes the message into the stack when it is first read.
      expect(error.stack).toContain(text)
      error.message = messageOf(error)
      return error
    })
    const [forged, harmless] = await locate(errors)
    expect(forged).toEqual(harmless as Located)
  }
)
