import { describe, expect, test } from 'bun:test'
import { Elysia, sse, status } from 'elysia'
import { logixlysia, useLogger as currentLogger } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { isElysia2 } from '../_helpers/elysia'
import { seededRandom } from '../_helpers/seeded'
import { sleep } from '../_helpers/sleep'

const say = (id: string): void => currentLogger().info(`body of ${id}`)

const asyncBody = async function* asyncBody(
  id: string
): AsyncGenerator<string> {
  yield 'data: 1\n\n'
  say(id)
  await sleep(0)
  say(id)
  yield 'data: 2\n\n'
}

/** Each body logs twice through `useLogger()`, after its first chunk. */
const BODIES: Record<string, (id: string) => unknown> = {
  asyncBody,
  promised: id => (id === '' ? id : Promise.resolve(asyncBody(id))),
  sseBody: async function* sseBody(id) {
    yield sse('1')
    say(id)
    yield sse('2')
    say(id)
  },
  statusBody: id => status(201, asyncBody(id)),
  syncBody: function* syncBody(id) {
    yield 'data: 1\n\n'
    say(id)
    yield 'data: 2\n\n'
    say(id)
  }
}

const logTo = (transport: MemoryTransport) =>
  logixlysia({
    config: {
      transports: [transport],
      useAsyncLocalStorage: true,
      useTransportsOnly: true
    }
  })

/**
 * Elysia awaits a handler only when its source returns a call. This one returns
 * a variable, read twice so that Bun does not put the call in its place.
 */
const answer = ({ params }: { params: { id: string; kind: string } }) => {
  const body = BODIES[params.kind]?.(params.id)
  if (body === undefined) {
    throw new Error(`There is no body named ${params.kind}`)
  }
  return body
}

/** Where the hooks of the plugin run without its wrap on Elysia 1.4. */
const PLACES = {
  'aot: false': (transport: MemoryTransport) =>
    new Elysia({ aot: false }).use(logTo(transport)).get('/:kind/:id', answer),
  'group()': (transport: MemoryTransport) =>
    new Elysia().group('/:kind', app =>
      app.use(logTo(transport)).get('/:id', answer)
    ),
  'guard()': (transport: MemoryTransport) =>
    new Elysia().guard({}, app =>
      app.use(logTo(transport)).get('/:kind/:id', answer)
    )
}

const get = (path: string): Request => new Request(`http://localhost${path}`)

type Reader = ReadableStreamDefaultReader<unknown>

/** Reads the bodies to their end, one chunk of one of them at a time. */
const readInTurns = async (
  open: Reader[],
  pick: (from: Reader[]) => Reader
): Promise<void> => {
  if (open.length === 0) {
    return
  }
  const reader = pick(open)
  const { done } = await reader.read()
  await readInTurns(done ? open.filter(other => other !== reader) : open, pick)
}

describe.each(Object.entries(PLACES))(
  'useLogger() in the body of a generator, with %s',
  (_name, mount) => {
    test.each(Array.from({ length: 20 }, (_, seed) => seed))(
      'belongs to its own request while others run, seed %d',
      async seed => {
        const { pick } = seededRandom(seed)
        const memory = createMemoryTransport()
        const app = mount(memory)
        const paths = Array.from(
          { length: 8 },
          (_, id) => `/${pick(Object.keys(BODIES))}/${id}`
        )

        const answers = await Promise.all(
          paths.map(path => app.handle(get(path)))
        )
        await readInTurns(
          answers.flatMap(({ body }) => (body ? [body.getReader()] : [])),
          pick
        )

        const said = memory
          .filter(({ message }) => message.startsWith('body of'))
          .map(({ message, path }) => `${path} got "${message}"`)
        const expected = paths.flatMap(path => {
          const line = `${path} got "body of ${path.split('/').at(-1)}"`
          return [line, line]
        })
        expect(said.toSorted()).toEqual(expected.toSorted())
      }
    )
  }
)

test.skipIf(isElysia2)(
  'with aot: false the later hooks of the app still get the generator',
  async () => {
    const returned = asyncBody('1')
    const seen: unknown[] = []
    const app = new Elysia({ aot: false })
      .use(logTo(createMemoryTransport()))
      .onAfterHandle(({ response, responseValue }) => {
        seen.push(responseValue ?? response)
      })
      .get('/', () => returned)

    const response = await app.handle(get('/'))

    expect(await response.text()).toBe('data: 1\n\ndata: 2\n\n')
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBe(returned)
    expect(Object.keys(returned)).toEqual([])
  }
)

test('the cleanup of a cancelled body logs to its own request', async () => {
  const memory = createMemoryTransport()
  const app = new Elysia({ aot: false })
    .use(logTo(memory))
    .get('/:id', async function* cleanUp({ params }) {
      try {
        yield 'data: 1\n\n'
        await sleep(0)
        yield 'data: 2\n\n'
      } finally {
        say(params.id)
      }
    })

  const [first] = await Promise.all([
    app.handle(get('/1')),
    app.handle(get('/2'))
  ])
  await first?.body?.cancel()

  expect(
    await memory.waitFor(({ message }) => message === 'body of 1')
  ).toMatchObject({ path: '/1' })
})

test('an iterator that answers many requests is changed once', async () => {
  // Elysia sends an iterator that is a plain object as JSON.
  class SharedIterator {
    readonly name = 'the shared iterator'
    next = () => {
      say(this.name)
      return Promise.resolve({ done: true, value: undefined })
    };
    [Symbol.asyncIterator] = () => this
  }
  const shared = new SharedIterator()
  const memory = createMemoryTransport()
  const app = new Elysia({ aot: false })
    .use(logTo(memory))
    .get('/:id', () => shared)

  await app.handle(get('/1'))
  const { next } = shared
  await app.handle(get('/2'))

  expect(shared.next).toBe(next)
  expect(
    memory
      .filter(({ message }) => message.startsWith('body of'))
      .map(({ path }) => path)
  ).toEqual(['/1', '/2'])
})
