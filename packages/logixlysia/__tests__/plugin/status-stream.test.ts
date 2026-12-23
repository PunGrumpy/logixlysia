import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Elysia, sse, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia, useLogger as currentLogger } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'

const logTo = (transport: MemoryTransport) =>
  logixlysia({
    config: {
      transports: [transport],
      useAsyncLocalStorage: true,
      useTransportsOnly: true
    }
  })

const CHUNKS = [1, 2, 3]

/** Runs in the body before each chunk. */
type Step = (chunk: number) => void

const generate = async function* generate(step: Step): AsyncGenerator<string> {
  for (const chunk of CHUNKS) {
    step(chunk)
    yield `chunk ${chunk}\n`
  }
}

const BODIES: Record<string, (step: Step) => unknown> = {
  'a generator': function* generateSync(step) {
    for (const chunk of CHUNKS) {
      step(chunk)
      yield `chunk ${chunk}\n`
    }
  },
  'an async generator': generate,
  'an async generator of sse() events': async function* generateEvents(step) {
    for (const chunk of CHUNKS) {
      step(chunk)
      yield sse(`chunk ${chunk}`)
    }
  },
  'an sse() generator': step => sse(generate(step))
}

const CODES = [200, 201, 404, 503]

/** The chunk each body fails at. */
const OUTCOMES: Record<string, number | undefined> = {
  ends: undefined,
  'fails after its first chunk': 2,
  'fails before its first chunk': 1
}

const CASES = CODES.flatMap(code =>
  Object.keys(BODIES).flatMap(body =>
    Object.keys(OUTCOMES).map(outcome => [code, body, outcome] as const)
  )
)

/** An error counts as a 500 when the client got a 2xx or 3xx. */
const levelOf = (code: number, failed: boolean): string => {
  if (code >= 500 || (failed && code < 400)) {
    return 'ERROR'
  }
  return code >= 400 ? 'WARNING' : 'INFO'
}

const readBody = async (response: Response): Promise<string> => {
  try {
    return await response.text()
  } catch (error) {
    return `fails with ${error}`
  }
}

/** Everything the client gets from `app`. */
const answerOf = async (app: {
  handle: (request: Request) => Promise<Response> | Response
}) => {
  try {
    const response = await app.handle(new Request('http://localhost/'))
    const { headers, status: code } = response
    return { body: await readBody(response), headers: [...headers], code }
  } catch (error) {
    // The server answers 500 here.
    return { body: `rejects with ${error}`, code: 500, headers: [] }
  }
}

const frozen = () => Object.freeze(status(201, sse(generate(() => {}))))

const handWritten = () => {
  const left = ['a', 'b']
  const iterator = {
    [Symbol.iterator]: () => iterator,
    next: () => ({ done: left.length === 0, value: left.shift() })
  }
  return status(201, iterator as never)
}

describe('a generator inside status()', () => {
  let consoleSpy: ReturnType<typeof spyConsole>

  // Elysia prints the error of a body that fails.
  beforeAll(() => {
    consoleSpy = spyConsole(['error', 'warn'])
  })

  afterAll(() => {
    consoleSpy.restore()
  })

  test.each(CASES)(
    'with status %p, %s that %s gets its line then',
    async (code, body, outcome) => {
      const memory = createMemoryTransport()
      const linesBefore: number[] = []
      const handler = () =>
        status(
          code,
          BODIES[body]?.(chunk => {
            linesBefore.push(memory.records.length)
            currentLogger().mergeContext({ chunk })
            if (chunk === OUTCOMES[outcome]) {
              throw new Error('upstream died')
            }
          })
        )

      const bare = await answerOf(new Elysia().get('/', handler))
      linesBefore.length = 0
      const logged = await answerOf(
        new Elysia().use(logTo(memory)).get('/', handler)
      )

      expect(logged).toEqual(bare)
      const failed = OUTCOMES[outcome] !== undefined
      const chunk = OUTCOMES[outcome] ?? CHUNKS.length
      expect(linesBefore).toEqual(Array.from({ length: chunk }, () => 0))
      expect(memory.records).toMatchObject([
        {
          context: { chunk },
          error: failed ? { message: 'upstream died' } : undefined,
          level: levelOf(logged.code, failed),
          status: logged.code
        }
      ])
    }
  )

  test('is logged when the client cancels it', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logTo(memory))
      .get('/', () => status(201, generate(() => {}) as never))

    const response = await app.handle(new Request('http://localhost/'))
    expect(memory.records).toEqual([])
    await response.body?.cancel()

    expect(await memory.waitFor(() => true)).toMatchObject({
      level: 'INFO',
      status: 201
    })
  })

  test('is handed to the later hooks in the result the app returned', async () => {
    const returned = status(201, generate(() => {}) as never)
    const seen: unknown[] = []
    const app = new Elysia()
      .use(logTo(createMemoryTransport()))
      .onAfterHandle(({ response, responseValue }) => {
        seen.push(responseValue ?? response)
      })
      .get('/', () => returned)

    const { body } = await answerOf(app)

    expect(body).toBe('chunk 1\nchunk 2\nchunk 3\n')
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBe(returned)
  })

  test('gets its line at the start when its result is frozen', async () => {
    const memory = createMemoryTransport()

    const bare = await answerOf(new Elysia().get('/', frozen))
    const logged = await answerOf(
      new Elysia().use(logTo(memory)).get('/', frozen)
    )

    expect(logged).toEqual(bare)
    expect(memory.records).toMatchObject([{ level: 'INFO', status: 201 }])
  })
})

const EVENTS = 'data: closed for maintenance\n\n'
const asEvents = (body: BodyInit): Response =>
  new Response(body, { headers: { 'content-type': 'text/event-stream' } })

const replaced: Record<string, () => unknown> = {
  'a generator': () => generate(() => {}),
  'a generator inside status()': () => status(201, generate(() => {}) as never),
  'an sse() generator': () => sse(generate(() => {}))
}

const replacements: Record<string, () => Response> = {
  'an event stream': () => asEvents(new Blob([EVENTS]).stream()),
  'text sent as an event stream': () => asEvents(EVENTS)
}

const hooks: Record<string, (answer: () => Response) => AnyElysia> = {
  afterHandle: answer => new Elysia().onAfterHandle(answer).as('global'),
  mapResponse: answer => new Elysia().mapResponse(answer).as('global')
}

test.each(
  Object.keys(replaced).flatMap(body =>
    Object.keys(hooks).flatMap(hook =>
      Object.keys(replacements).map(
        replacement => [hook, replacement, body] as const
      )
    )
  )
)(
  'a later %s hook that sends %s in place of %s gets one line',
  async (hook, replacement, body) => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logTo(memory))
      .use(hooks[hook]?.(replacements[replacement] as () => Response) as never)
      .get('/', replaced[body] as () => never)

    const answer = await answerOf(app)
    await memory.waitFor(() => true)

    expect(answer.body).toBe(EVENTS)
    expect(memory.records).toHaveLength(1)
  }
)

test('an iterator written by hand inside status() gets the answer it got', async () => {
  const bare = await answerOf(new Elysia().get('/', handWritten))
  const logged = await answerOf(
    new Elysia().use(logTo(createMemoryTransport())).get('/', handWritten)
  )

  expect(logged).toEqual(bare)
})
