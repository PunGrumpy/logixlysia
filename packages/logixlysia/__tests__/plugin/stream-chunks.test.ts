import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { sleep } from '../_helpers/sleep'

/** What an app can put into a stream, whether Bun can send it or not. */
const CHUNKS: Record<string, () => unknown> = {
  'a Blob': () => new Blob(['x']),
  'a Buffer': () => Buffer.from('x'),
  'a DataView': () => new DataView(new ArrayBuffer(1)),
  'a Date': () => new Date(0),
  'a SharedArrayBuffer': () => new SharedArrayBuffer(1),
  'a String object': () => new Object('x'),
  'a Uint16Array': () => new Uint16Array(1),
  'a Uint8Array': () => new Uint8Array(1),
  'a bigint': () => 1n,
  'a boolean': () => true,
  'a function': () => sleep,
  'a number': () => 1,
  'a promise': () => Promise.resolve('x'),
  'a string': () => 'x',
  'a symbol': () => Symbol('x'),
  'an ArrayBuffer': () => new ArrayBuffer(1),
  'an array': () => ['x'],
  'an empty Uint8Array': () => new Uint8Array(),
  'an empty string': () => '',
  'an object': () => ({ n: 1 }),
  null: () => null,
  undefined: () => {}
}

const HEAD: Record<string, string[]> = { first: [], later: ['head\n'] }
const TAIL = 'tail\n'

const CASES = Object.keys(CHUNKS).flatMap(chunk =>
  Object.keys(HEAD).map(place => [chunk, place] as const)
)

const routes = new Elysia()
for (const [index, [chunk, place]] of CASES.entries()) {
  routes.get(`/${index}`, () => {
    const left = [...(HEAD[place] ?? []), CHUNKS[chunk]?.(), TAIL]
    const body = new ReadableStream({
      pull: async controller => {
        // Bun before 1.4 ends the process at a bad chunk that is there at once.
        await sleep(1)
        if (left.length === 0) {
          controller.close()
        } else {
          controller.enqueue(left.shift())
        }
      }
    })
    return new Response(body, {
      headers: { 'content-type': 'application/x-ndjson' }
    })
  })
}

const memory = createMemoryTransport()
const bare = new Elysia().use(routes)
const logged = new Elysia()
  .use(
    logixlysia({ config: { transports: [memory], useTransportsOnly: true } })
  )
  .use(routes)

/** What the client gets from a server that may end the answer too early. */
const receive = async (app: typeof bare, path: string): Promise<string> => {
  try {
    // On a kept connection `fetch` repeats a request whose answer breaks off.
    const response = await fetch(new URL(path, app.server?.url), {
      keepalive: false
    })
    return `${response.status} ${await response.text()}`
  } catch {
    return 'the answer breaks off'
  }
}

describe('a stream with a chunk that Bun may not be able to send', () => {
  beforeAll(() => {
    bare.listen(0)
    logged.listen(0)
  })

  afterAll(async () => {
    await Promise.all([bare.stop(true), logged.stop(true)])
  })

  test.each(CASES.map(([chunk, place], index) => [chunk, place, index]))(
    '%s, sent %s, is an error in the line only when it ends the answer',
    async (_chunk, _place, index) => {
      const path = `/${index}`

      const answer = await receive(bare, path)

      expect(await receive(logged as never, path)).toBe(answer)
      const record = await memory.waitFor(line => line.path === path)
      expect(record).toMatchObject(
        answer.endsWith(TAIL)
          ? { error: undefined, level: 'INFO', status: 200 }
          : {
              error: { message: expect.stringContaining('neither text nor') },
              level: 'ERROR',
              status: 200
            }
      )
      expect(memory.filter(line => line.path === path)).toHaveLength(1)
    }
  )
})
