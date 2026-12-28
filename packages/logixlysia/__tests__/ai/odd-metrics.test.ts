import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { aiMiddleware, mergeAIMetrics } from '../../src/ai'
import type { AIMetrics } from '../../src/ai'
import type { RequestScopedLogger } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'

/** `context.ai` on the access line of a request whose handler runs `calls`. */
const recordedBy = async (
  calls: (log: RequestScopedLogger) => unknown
): Promise<unknown> => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({ config: { transports: [memory], useTransportsOnly: true } })
    )
    .get('/', async ({ log }) => {
      await calls(log)
      return 'ok'
    })
  await app.handle(new Request('http://localhost/'))
  return memory.last()?.context?.ai
}

const model = { modelId: 'm', provider: 'p' }

const answer = (tokens: unknown) => ({
  finishReason: { unified: 'stop' },
  usage: {
    inputTokens: { total: tokens as number },
    outputTokens: { reasoning: tokens as number, total: tokens as number }
  }
})

const ODD_COUNTS = [Number.NaN, Infinity, -Infinity, -1, '12', null, {}]

describe('a token count that is not a number of tokens', () => {
  test.each(
    ODD_COUNTS.flatMap(odd => [
      [1000, odd],
      [odd, 1000]
    ])
  )('%p, then %p from a provider: the 1000 are counted', async (...counts) => {
    const ai = await recordedBy(log =>
      Promise.all(
        counts.map(tokens =>
          aiMiddleware(log).wrapGenerate({
            doGenerate: () => Promise.resolve(answer(tokens)),
            model
          })
        )
      )
    )
    expect(ai).toMatchObject({
      calls: 2,
      inputTokens: 1000,
      outputTokens: 1000,
      reasoningTokens: 1000,
      totalTokens: 2000
    })
  })

  test('from a provider that gives no other count is left out', async () => {
    const ai = await recordedBy(log =>
      aiMiddleware(log).wrapGenerate({
        doGenerate: () => Promise.resolve(answer(Number.NaN)),
        model
      })
    )
    expect(ai).toEqual({
      calls: 1,
      finishReason: 'stop',
      model: 'm',
      msToFinish: expect.any(Number),
      provider: 'p'
    })
  })

  // `usage.input + usage.cached` is NaN when the SDK has no `cached`.
  test.each([Number.NaN, Infinity, '12', null])(
    '%p in mergeAIMetrics changes no total',
    async odd => {
      const ai = await recordedBy(log => {
        mergeAIMetrics(log, {
          costUsd: 0.5,
          inputTokens: 1000,
          msToFinish: 20,
          tokensPerSecond: 10
        })
        mergeAIMetrics(log, {
          calls: odd,
          costUsd: odd,
          inputTokens: odd,
          msToFinish: odd
        } as AIMetrics)
        mergeAIMetrics(log, { tokensPerSecond: Number.NaN })
      })
      expect(ai).toEqual({
        calls: 3,
        costUsd: 0.5,
        inputTokens: 1000,
        msToFinish: 20,
        tokensPerSecond: 10
      })
    }
  )
})

// What `result.usage` gives when an SDK answers without one.
test.each([undefined, null])(
  'mergeAIMetrics with %p for its metrics records nothing',
  async metrics => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(
        logixlysia({
          config: { transports: [memory], useTransportsOnly: true }
        })
      )
      .get('/', ({ log, request, store }) => {
        mergeAIMetrics(log, { inputTokens: 5 })
        mergeAIMetrics(log, metrics as never)
        mergeAIMetrics(store.logger, request, metrics as never)
        return 'ok'
      })

    const response = await app.handle(new Request('http://localhost/'))

    expect([response.status, await response.text()]).toEqual([200, 'ok'])
    expect(memory.last()?.context?.ai).toEqual({ calls: 1, inputTokens: 5 })
  }
)
