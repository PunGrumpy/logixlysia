import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Elysia, sse } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia, useLogger as currentLogger } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'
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

    // Elysia 2 treats a body as the hooks of the app ask for, so this app has
    // the ones that the plugin has.
    const bare = await visit(
      plan,
      new Elysia().onAfterHandle(() => {}).onAfterResponse(() => {})
    )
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
