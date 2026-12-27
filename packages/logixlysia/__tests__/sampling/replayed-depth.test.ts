import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { Mock } from 'bun:test'
import { Elysia } from 'elysia'
import { createClickHouseTransport } from '../../src/clickhouse'
import { flushLogixlysia, logixlysia } from '../../src/index'
import type { Options, SamplingConfig } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'

let fetched: Mock<typeof fetch>
let spy: ReturnType<typeof spyConsole>
beforeEach(() => {
  spy = spyConsole()
  fetched = spyOn(globalThis, 'fetch').mockImplementation((() =>
    Promise.resolve(Response.json({}))) as unknown as typeof fetch)
})
afterEach(() => {
  spy.restore()
  fetched.mockRestore()
})

/** What every sink wrote for a value `depth` levels deep that is edited later. */
const written = async (
  depth: number,
  config: NonNullable<Options['config']>
): Promise<string> => {
  const options: Options = {
    config: {
      disableFileLogging: true,
      showStartupMessage: false,
      transports: [createClickHouseTransport({ url: 'http://ch.localhost' })],
      ...config
    }
  }
  const app = new Elysia().use(logixlysia(options)).get('/', ({ log, set }) => {
    const last = { state: 'when logged' }
    let value: Record<string, unknown> = last
    for (let level = 1; level < depth; level += 1) {
      value = { n: value }
    }
    log.info('note', value)
    last.state = 'edited'
    set.status = 500
    return 'done'
  })
  await app.handle(new Request('http://localhost/'))
  await flushLogixlysia(options, { close: true })
  const printed = Object.values(spy.spies).flatMap(({ mock }) =>
    mock.calls.flat()
  )
  const sent = fetched.mock.calls.map(([, init]) => init?.body)
  return [...printed, ...sent].join('\n')
}

const levelsOf = async (depth: number, sampling?: SamplingConfig) => {
  const text = await written(depth, { consoleFormat: 'json', sampling })
  spy.spies.info.mockClear()
  fetched.mockClear()
  return [text.split('n":').length, text.split('when logged').length]
}

// Seeds 362 and 525 of a twin-oracle swarm: the value was 62 levels down.
describe('a line that tail sampling holds back', () => {
  const depths = Array.from({ length: 24 }, (_, index) => index + 56)

  test.each([
    ['text', false],
    ['text', true],
    ['json', false],
    ['json', true]
  ] as const)(
    'shows no later edit at any depth (%s console, autoRedact %p)',
    async (consoleFormat, autoRedact) => {
      const edited: number[] = []
      for await (const depth of depths) {
        const text = await written(depth, {
          autoRedact,
          consoleFormat,
          contextDepth: 100,
          sampling: { head: { INFO: 0 }, tail: { status: 500 } }
        })
        expect(text).toContain('note')
        if (text.includes('edited')) {
          edited.push(depth)
        }
      }
      expect(edited).toEqual([])
    }
  )

  test('is as deep as a line that is written at once', async () => {
    const [direct, held]: number[][][] = [[], []]
    for await (const depth of depths) {
      direct?.push(await levelsOf(depth))
      held?.push(
        await levelsOf(depth, { head: { INFO: 0 }, tail: { status: 500 } })
      )
    }
    expect(held).toEqual(direct as number[][])
  })
})
