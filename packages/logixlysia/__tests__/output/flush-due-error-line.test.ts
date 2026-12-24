import { expect, spyOn, test } from 'bun:test'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'

const batching = (): { options: Options; sent: string[] } => {
  const held: string[] = []
  const sent: string[] = []
  return {
    options: {
      config: {
        showStartupMessage: false,
        transports: [
          {
            flush: () => {
              sent.push(...held.splice(0))
            },
            log: level => {
              held.push(level)
            }
          }
        ],
        useTransportsOnly: true
      }
    },
    sent
  }
}

const boom = (): never => {
  throw new Error('boom')
}

// The Lambda recipe in migration-from-evlog.mdx: await the response, then
// await flushLogixlysia, then freeze.
test('a flush after a failed request sends its line with aot: false', async () => {
  const { options, sent } = batching()
  const app = new Elysia({ aot: false }).use(logixlysia(options)).get('/', boom)

  const response = await app.handle(new Request('http://localhost/'))
  await flushLogixlysia(options)

  expect(response.status).toBe(500)
  expect(sent).toEqual(['ERROR'])
})

test('a flush after a failed request sends its line inside group()', async () => {
  const { options, sent } = batching()
  const app = new Elysia().group('/g', group =>
    group.use(logixlysia(options)).get('/', boom)
  )

  const response = await app.handle(new Request('http://localhost/g/'))
  await flushLogixlysia(options)

  expect(response.status).toBe(500)
  expect(sent).toEqual(['ERROR'])
})

test('a flush with timeoutMs 0 does not wait for the line of a failed request', async () => {
  const { options } = batching()
  const app = new Elysia({ aot: false }).use(logixlysia(options)).get('/', boom)
  await app.handle(new Request('http://localhost/'))

  let waited = false
  setImmediate(() => {
    waited = true
  })
  await flushLogixlysia(options, { timeoutMs: 0 })

  expect(waited).toBe(false)
})

// Vitest and Jest replace `setImmediate` too, and run nothing by themselves.
test.each([
  ['an answered', () => 'ok', 'INFO'],
  ['a failed', boom, 'ERROR']
])(
  'a flush after %s request resolves under fake timers',
  async (_name, handler, level) => {
    const { options, sent } = batching()
    const app = new Elysia({ aot: false })
      .use(logixlysia(options))
      .get('/', handler)
    const held = spyOn(globalThis, 'setImmediate').mockImplementation(
      (() => 0) as never
    )
    try {
      await app.handle(new Request('http://localhost/'))
      await flushLogixlysia(options)
    } finally {
      held.mockRestore()
    }

    expect(sent).toEqual([level])
  }
)
