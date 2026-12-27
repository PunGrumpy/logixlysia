import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src/index'
import { createMemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'

let spy: ReturnType<typeof spyConsole>
beforeEach(() => {
  spy = spyConsole()
})
afterEach(() => {
  spy.restore()
})

// A boxed string has a `link` method, which was printed as `error.link`.
describe('log.error with a boxed primitive', () => {
  test.each([
    ['a string', new Object('no space left'), 'no space left'],
    ['a number', new Object(503), '503']
  ])('logs %s as its text', async (_, thrown, text) => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            showStartupMessage: false,
            transports: [memory],
            useColors: false
          }
        })
      )
      .get('/', ({ log }) => {
        log.error(thrown)
        return 'done'
      })
    await app.handle(new Request('http://localhost/'))
    const [printed] = spy.spies.error.mock.calls.at(-1) as unknown as [string]
    expect(printed).toEndWith(` ${text}`)
    expect(memory.records[0]?.error).toEqual({ message: text, value: text })
  })
})
