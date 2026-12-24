import { describe, expect, test } from 'bun:test'
import { aiMiddleware } from '../../src/ai'

const model = { modelId: 'm', provider: 'p' }
const finish = {
  finishReason: { unified: 'stop' },
  usage: { inputTokens: { total: 3 }, outputTokens: { total: 4 } }
}

/** What a model of the wrong version, or a broken gateway, can put in an answer. */
const createOddParts = (): [string, unknown][] => {
  const revoked = Proxy.revocable({}, {})
  revoked.revoke()
  return [
    ['null', null],
    ['undefined', undefined],
    ['a number', 7],
    [
      'an object whose type throws',
      {
        get type(): string {
          throw new Error('no type')
        }
      }
    ],
    [
      'a tool call whose name throws',
      {
        get toolName(): string {
          throw new Error('no name')
        },
        type: 'tool-call'
      }
    ],
    ['a revoked Proxy', revoked.proxy]
  ]
}

const streamOf = (chunks: unknown[]): ReadableStream =>
  new ReadableStream({
    start: controller => {
      for (const chunk of chunks) {
        controller.enqueue(chunk)
      }
      controller.close()
    }
  })

/** Not `for await`: on Bun 1.3 it looks for a `then` on each chunk. */
const readAll = async (
  reader: ReadableStreamDefaultReader<unknown>
): Promise<unknown[]> => {
  const { done, value } = await reader.read()
  return done ? [] : [value, ...(await readAll(reader))]
}

const createLog = () => {
  const merged: unknown[] = []
  const log = {
    info: () => {},
    mergeContext: (context: unknown) => {
      merged.push(context)
    },
    warn: () => {}
  }
  return { log, merged }
}

describe.each(createOddParts())('a model that answers %s', (_, part) => {
  test('gives the app what it returned', async () => {
    const answer = { ...finish, content: [part] }

    const result = await aiMiddleware(createLog().log).wrapGenerate({
      doGenerate: () => Promise.resolve(answer as never),
      model
    })

    expect(Object.is(result, answer)).toBe(true)
  })

  test('streams all its chunks, and the call still has its record', async () => {
    const chunks = [part, { ...finish, type: 'finish' }]
    const { log, merged } = createLog()

    const { stream } = await aiMiddleware(log).wrapStream({
      doStream: () => Promise.resolve({ stream: streamOf(chunks) }),
      model
    })
    const received = await readAll(stream.getReader())

    expect(received.map((chunk, index) => chunk === chunks[index])).toEqual([
      true,
      true
    ])
    expect(merged).toHaveLength(1)
  })
})
