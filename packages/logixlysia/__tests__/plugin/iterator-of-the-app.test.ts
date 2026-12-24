import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Elysia, sse } from 'elysia'
import type { AnyElysia, Context } from 'elysia'
import { logixlysia, useLogger as currentLogger } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'
import { Cursor } from '../_helpers/cursor'
import { layouts } from '../_helpers/layouts'
import { seededRandom } from '../_helpers/seeded'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

const logTo = (transport: MemoryTransport) =>
  logixlysia({
    config: {
      transports: [transport],
      useAsyncLocalStorage: true,
      useTransportsOnly: true
    }
  })

/**
 * Hooks that read what those of the plugin read. Elysia treats a body as the
 * hooks of the app ask for: 2.x gives one that reads it a copy of the stream.
 */
const readingHooks = (): AnyElysia =>
  new Elysia()
    .onAfterHandle({ as: 'global' }, ({ response, responseValue, set }) => {
      expect([response, responseValue, set]).toHaveLength(3)
    })
    .onAfterResponse({ as: 'global' }, ({ response, responseValue, set }) => {
      expect([response, responseValue, set]).toHaveLength(3)
    })

let consoleSpy: ReturnType<typeof spyConsole>

// Elysia prints the error of a body that fails.
beforeAll(() => {
  consoleSpy = spyConsole(['error', 'warn'])
})

afterAll(() => {
  consoleSpy.restore()
})

interface Plan {
  failsAt: number | undefined
  hasReturn: boolean
  isAsync: boolean
  isEvents: boolean
  leavesAfter: number | undefined
  leavesBySignal: boolean
  length: number
  /** From this value on the source gives nothing until it is told to stop. */
  waitsAt: number | undefined
}

const planOf = (seed: number): Plan => {
  const { pick, upTo } = seededRandom(seed)
  const isAsync = pick([true, true, false])
  return {
    failsAt: pick([undefined, undefined, upTo(4)]),
    hasReturn: pick([true, true, true, false]),
    isAsync,
    isEvents: pick([true, false, false]),
    leavesAfter: pick([undefined, undefined, upTo(4)]),
    leavesBySignal: pick([true, false]),
    length: upTo(5),
    waitsAt: isAsync ? pick([undefined, undefined, 1 + upTo(3)]) : undefined
  }
}

type Step = IteratorResult<string | undefined>

const END: Step = { done: true, value: undefined }

/** An iterator written by hand, as a cursor or a pub/sub client gives one. */
class Source {
  readonly calls: string[] = []
  readonly quiet: PromiseWithResolvers<void> = Promise.withResolvers()
  readonly return?: () => unknown
  readonly #plan: Plan
  readonly #stopped = Promise.withResolvers<Step>()
  #given = 0

  constructor(plan: Plan) {
    this.#plan = plan
    if (plan.hasReturn) {
      this.return = () => {
        this.calls.push('return')
        this.#stopped.resolve(END)
        return plan.isAsync ? this.#stopped.promise : END
      }
    }
    Reflect.defineProperty(
      this,
      plan.isAsync ? Symbol.asyncIterator : Symbol.iterator,
      { value: () => this }
    )
  }

  next(): Promise<Step> | Step {
    this.calls.push('next')
    return this.#plan.isAsync ? this.#later() : this.#now()
  }

  #now(): Step {
    const index = this.#given
    this.#given += 1
    if (index === this.#plan.failsAt) {
      throw new Error('upstream died')
    }
    return index < this.#plan.length
      ? { done: false, value: `chunk ${index}\n` }
      : END
  }

  async #later(): Promise<Step> {
    if (this.#given === this.#plan.waitsAt) {
      this.quiet.resolve()
      return await this.#stopped.promise
    }
    await Promise.resolve()
    return this.#now()
  }
}

/** What the source was asked, and what the client got of it. */
const visit = async (plan: Plan, app: AnyElysia) => {
  const source = new Source(plan)
  const client = new AbortController()
  const chunks: string[] = []
  const giveUp = async (): Promise<undefined> => {
    await source.quiet.promise
    await sleep(0)
  }
  const read = async (
    reader: ReadableStreamDefaultReader<Uint8Array>
  ): Promise<void> => {
    const next =
      chunks.length === plan.leavesAfter
        ? undefined
        : await Promise.race([reader.read(), giveUp()])
    if (next === undefined) {
      // A source that is about to end does so with and without the plugin.
      await sleep(0)
      await (plan.leavesBySignal ? client.abort() : reader.cancel())
    } else if (!next.done) {
      // Elysia 1.4 enqueues text, which only a server turns into bytes.
      chunks.push(await new Response(next.value as BodyInit).text())
      await read(reader)
    }
  }
  try {
    const response: Response = await app
      .get('/', () => (plan.isEvents ? sse(source as never) : source) as never)
      .handle(new Request('http://localhost/', { signal: client.signal }))
    if (response.body) {
      await read(response.body.getReader())
    }
  } catch (error) {
    chunks.push(`fails with ${error}`)
  }
  await sleep(1)
  return { calls: source.calls, chunks }
}

test.each(Array.from({ length: 100 }, (_, seed) => seed))(
  'an iterator is asked the same with and without the plugin (seed %i)',
  async seed => {
    const plan = planOf(seed)
    const memory = createMemoryTransport()

    const bare = await visit(plan, new Elysia().use(readingHooks()))
    const logged = await visit(plan, new Elysia().use(logTo(memory)))

    expect(logged).toEqual(bare)
    expect(memory.records).toHaveLength(1)
  }
)

test('an iterator that waits is released as its client leaves', async () => {
  const memory = createMemoryTransport()
  const source = new Source({
    failsAt: undefined,
    hasReturn: true,
    isAsync: true,
    isEvents: false,
    leavesAfter: undefined,
    leavesBySignal: true,
    length: 5,
    waitsAt: 1
  })
  const app = new Elysia()
    .use(logTo(memory))
    .get('/', () => source as never)
    .listen(0)
  const client = new AbortController()
  try {
    const response = await fetch(`http://localhost:${app.server?.port}/`, {
      signal: client.signal
    })
    await response.body?.getReader().read()
    await source.quiet.promise
    client.abort()

    await waitFor(() => source.calls.includes('return'))

    expect(source.calls).toEqual(['next', 'next', 'return'])
    expect(memory.records).toMatchObject([{ level: 'INFO', status: 200 }])
  } finally {
    await app.stop(true)
  }
})

test('the cleanup of a cancelled generator logs to its own request', async () => {
  const memory = createMemoryTransport()
  const app = new Elysia().use(logTo(memory)).get('/', async function* body() {
    try {
      yield 'one'
      yield 'two'
    } finally {
      currentLogger().info('cleaned up')
    }
  })

  const response = await app.handle(new Request('http://localhost/'))
  const reader = response.body?.getReader()
  await reader?.read()
  await reader?.cancel()
  await memory.waitFor(({ message }) => message === 'cleaned up')

  expect(memory.records.map(({ message }) => message)).toContain('cleaned up')
})

/** Three letters, as an object literal that has a `next()`. */
const letters = (): { next: () => Step } => {
  const left = ['a', 'b', 'c']
  return {
    next: () => {
      const value = left.shift()
      return value === undefined ? END : { done: false, value }
    }
  }
}

/** Hands on itself, whoever asks for the iterator. */
const lettersNow = (): Iterable<string> => {
  const source = {
    ...letters(),
    [Symbol.iterator]: () => source as Iterator<string>
  }
  return source
}

const lettersLater = (): AsyncIterable<string> => {
  const { next } = letters()
  const source = {
    [Symbol.asyncIterator]: () => source as AsyncIterator<string>,
    next: async () => {
      await Promise.resolve()
      return next()
    }
  }
  return source
}

const BODIES = [
  letters,
  lettersNow,
  lettersLater,
  () =>
    new Source({
      failsAt: undefined,
      hasReturn: false,
      isAsync: false,
      isEvents: false,
      leavesAfter: undefined,
      leavesBySignal: false,
      length: 3,
      waitsAt: undefined
    }),
  () => new Cursor([]),
  () => new Cursor([{ value: 'one' }, { value: 'two' }])
]

/** Elysia 2 fails a body whose `next()` gives `null`. */
const textOf = async (response: Response): Promise<string> => {
  try {
    return await response.text()
  } catch (error) {
    return `fails with ${error}`
  }
}

type Answering = Pick<Context, 'set' | 'status'>

/** Elysia sends some bodies as JSON once the answer has a header or a status. */
const ANSWERS: ((context: Answering, body: unknown) => unknown)[] = [
  (_context, body) => body,
  ({ set }, body) => {
    set.headers['x-kind'] = 'letters'
    return body
  },
  ({ set }, body) => {
    set.status = 201
    return body
  },
  ({ status }, body) => status(202, body)
]

// Elysia also looks at which fields a handler or a hook takes, and each of them
// takes `set` once the plugin is there.
const HANDLERS = BODIES.flatMap(body =>
  ANSWERS.map(
    answer =>
      ({ set, status }: Context) =>
        answer({ set, status }, body())
  )
)

test.each(layouts)(
  'an iterator gets the answer that Elysia alone gives (%s)',
  async (_layout, make) => {
    const memory = createMemoryTransport()
    const answersWith = async (plugin: () => AnyElysia) => {
      const app = make({
        before: bare => bare,
        plugin,
        routes: parent => {
          for (const [id, handler] of HANDLERS.entries()) {
            parent.get(`/${id}`, handler as never)
          }
          return parent
        }
      })
      return await Array.fromAsync(HANDLERS, async (_handler, id) => {
        const response = await app.handle(new Request(`http://localhost/${id}`))
        const { headers, status } = response
        return [status, headers.get('content-type'), await textOf(response)]
      })
    }
    const bare = await answersWith(readingHooks)

    expect(await answersWith(() => logTo(memory))).toEqual(bare)
    await memory.waitFor(() => memory.records.length === bare.length)
    expect(memory.records.map(({ status }) => status)).toEqual(
      bare.map(([status]) => status as number)
    )
  }
)

// What a hook of the app makes of the iterator that a handler returned.
const HOOKS: [string, () => unknown, (body: never) => unknown][] = [
  [
    'reads it',
    lettersNow,
    async function* upper(body: Iterable<string>) {
      for (const letter of body) {
        yield letter.toUpperCase()
      }
    }
  ],
  [
    'awaits it',
    lettersLater,
    async function* upper(body: AsyncIterable<string>) {
      for await (const letter of body) {
        yield letter.toUpperCase()
      }
    }
  ],
  ['takes its first value', lettersNow, ([first]: Iterable<string>) => first]
]

test.each(HOOKS)(
  'a hook that %s gives the same answer with and without the plugin',
  async (_does, body, hook) => {
    const memory = createMemoryTransport()
    const answerOf = async (app: AnyElysia) => {
      const response: Response = await app
        .onAfterHandle(
          ({ response: returned, responseValue }) =>
            hook((responseValue ?? returned) as never) as never
        )
        .get('/', () => body() as never)
        .handle(new Request('http://localhost/'))
      return {
        isStream: response.headers.has('transfer-encoding'),
        linesBefore: memory.records.length,
        status: response.status,
        text: await response.text()
      }
    }
    // With such a hook Elysia 2 hands each iterator on as an async one.
    const bare = await answerOf(new Elysia().onAfterResponse(() => {}))

    expect(await answerOf(new Elysia().use(logTo(memory)))).toEqual({
      ...bare,
      linesBefore: bare.isStream ? 0 : 1
    })
    await memory.waitFor(() => memory.records.length > 0)
    expect(memory.records).toMatchObject([{ status: bare.status }])
  }
)
