import { describe, expect, mock, test } from 'bun:test'
import { generateText, wrapLanguageModel } from 'ai'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { aiMiddleware, mergeAIMetrics } from '../../src/ai'
import type { RequestScopedLogger } from '../../src/interfaces'

const usage = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 12, total: 12 },
  outputTokens: { reasoning: 1, text: 4, total: 5 }
}
const finishReason = { raw: 'stop', unified: 'stop' } as const

const streamChunks = [
  { type: 'stream-start' as const, warnings: [] },
  { id: '1', type: 'text-start' as const },
  { delta: 'he', id: '1', type: 'text-delta' as const },
  { delta: 'llo', id: '1', type: 'text-delta' as const },
  { id: '1', type: 'text-end' as const },
  { finishReason, type: 'finish' as const, usage }
]

const mockModel = (): MockLanguageModelV4 =>
  new MockLanguageModelV4({
    doGenerate: () =>
      Promise.resolve({
        content: [{ text: 'hi', type: 'text' }],
        finishReason,
        usage,
        warnings: []
      }),
    modelId: 'mock-model',
    provider: 'mock-provider'
  })

const cachedModel = (): MockLanguageModelV4 =>
  new MockLanguageModelV4({
    doGenerate: () =>
      Promise.resolve({
        content: [{ text: 'hi', type: 'text' }],
        finishReason,
        usage: {
          ...usage,
          inputTokens: {
            cacheRead: 900,
            cacheWrite: 100,
            noCache: 200,
            total: 1200
          }
        },
        warnings: []
      }),
    modelId: 'cached-model',
    provider: 'mock-provider'
  })

const modelReporting = (
  reported: Record<string, unknown>
): MockLanguageModelV4 =>
  new MockLanguageModelV4({
    doGenerate: () =>
      Promise.resolve({
        content: [{ text: 'hi', type: 'text' }],
        finishReason,
        usage: reported as typeof usage,
        warnings: []
      }),
    modelId: 'reporting-model',
    provider: 'mock-provider'
  })

const rejectingModel = (): MockLanguageModelV4 =>
  new MockLanguageModelV4({
    doGenerate: () => Promise.reject(new Error('model down')),
    modelId: 'mock-model',
    provider: 'mock-provider'
  })

const wrapped = (
  log: RequestScopedLogger,
  model = mockModel(),
  options?: Parameters<typeof aiMiddleware>[1]
) => wrapLanguageModel({ middleware: aiMiddleware(log, options), model })

const capturingPlugin = () => {
  const lines: { ai?: Record<string, unknown> }[] = []
  const plugin = logixlysia({
    config: {
      transports: [
        {
          log: (_level, _message, meta) => {
            const context = meta?.context as
              | { ai?: Record<string, unknown> }
              | undefined
            lines.push({ ai: context?.ai })
          }
        }
      ],
      useTransportsOnly: true
    }
  })
  return { lines, plugin }
}

const post = (path: string): Request =>
  new Request(`http://localhost${path}`, { method: 'POST' })

const mockLog = () => ({ info: mock(), mergeContext: mock(), warn: mock() })

const prices = {
  'cached-model': { cacheRead: 0.2, cacheWrite: 2.5, input: 2, output: 10 },
  'mock-model': { input: 3, output: 15 }
}

type Prices = NonNullable<Parameters<typeof aiMiddleware>[1]>['prices']

const callWith = (
  log: RequestScopedLogger,
  model: MockLanguageModelV4,
  table: Prices = prices
) =>
  generateText({ model: wrapped(log, model, { prices: table }), prompt: 'x' })

const lineAfter = async (
  handle: (log: RequestScopedLogger) => Promise<unknown>
): Promise<Record<string, unknown> | undefined> => {
  const { lines, plugin } = capturingPlugin()
  const app = new Elysia().use(plugin).post('/', async ({ log }) => {
    await handle(log)
    return 'ok'
  })

  await app.handle(post('/'))

  return lines[0]?.ai
}

const lastMergedAI = (
  log: ReturnType<typeof mockLog>
): Record<string, unknown> | undefined => {
  const [merged] = log.mergeContext.mock.calls.at(-1) ?? []
  return (merged as { ai?: Record<string, unknown> } | undefined)?.ai
}

const withoutNoCache = (): MockLanguageModelV4 =>
  modelReporting({
    inputTokens: { cacheRead: 900, cacheWrite: 100, total: 1200 },
    outputTokens: { reasoning: undefined, total: 5 }
  })

const withoutTokenCounts = (): MockLanguageModelV4 =>
  modelReporting({
    inputTokens: { total: undefined },
    outputTokens: { reasoning: undefined, total: undefined }
  })

describe('aiMiddleware prices', () => {
  test("prices a call at its model's rate", async () => {
    const ai = await lineAfter(log => callWith(log, mockModel()))

    expect(ai?.costUsd).toBeCloseTo(0.000111, 12)
  })

  test('sums two models in one request, each at its own rate', async () => {
    const ai = await lineAfter(async log => {
      await callWith(log, mockModel())
      await callWith(log, cachedModel())
    })

    expect(ai?.costUsd).toBeCloseTo(0.000991, 12)
    expect(ai).toMatchObject({ calls: 2, model: 'cached-model' })
  })

  test('prices cache reads and writes at their own rates', async () => {
    const ai = await lineAfter(log => callWith(log, cachedModel()))

    expect(ai?.costUsd).toBeCloseTo(0.00088, 12)
  })

  test('prices cache tokens at the input rate when the table has no cache rate', async () => {
    const ai = await lineAfter(log =>
      callWith(log, cachedModel(), { 'cached-model': { input: 2, output: 10 } })
    )

    expect(ai?.costUsd).toBeCloseTo(0.00245, 12)
  })

  test('uses only the cache rate that is set', async () => {
    const ai = await lineAfter(log =>
      callWith(log, cachedModel(), {
        'cached-model': { cacheRead: 0.2, input: 2, output: 10 }
      })
    )

    expect(ai?.costUsd).toBeCloseTo(0.00083, 12)
  })

  test('derives uncached input from the total when the provider reports no noCache', async () => {
    const ai = await lineAfter(log =>
      callWith(log, withoutNoCache(), {
        'reporting-model': {
          cacheRead: 0.2,
          cacheWrite: 2.5,
          input: 2,
          output: 10
        }
      })
    )

    expect(ai?.costUsd).toBeCloseTo(0.00088, 12)
  })

  test('a model missing from the table adds no cost', async () => {
    const ai = await lineAfter(log =>
      callWith(log, mockModel(), { 'other-model': { input: 1, output: 1 } })
    )

    expect(ai?.calls).toBe(1)
    expect(ai).not.toHaveProperty('costUsd')
  })

  test('a known and an unknown model in one request count only the known one', async () => {
    const ai = await lineAfter(async log => {
      const table = { 'mock-model': { input: 3, output: 15 } }
      await callWith(log, mockModel(), table)
      await callWith(log, cachedModel(), table)
    })

    expect(ai?.costUsd).toBeCloseTo(0.000111, 12)
  })

  test('no table adds no cost', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai?.calls).toBe(1)
    expect(lines[0]?.ai).not.toHaveProperty('costUsd')
  })

  test('a call that reported no token counts adds no cost', async () => {
    const ai = await lineAfter(log =>
      callWith(log, withoutTokenCounts(), {
        'reporting-model': { input: 3, output: 15 }
      })
    )

    expect(ai?.calls).toBe(1)
    expect(ai).not.toHaveProperty('costUsd')
  })

  test('a cost too large for a number is left out', async () => {
    const ai = await lineAfter(log =>
      callWith(
        log,
        modelReporting({
          inputTokens: { noCache: 1e300, total: 1e300 },
          outputTokens: { reasoning: undefined, total: 5 }
        }),
        { 'reporting-model': { input: 1e300, output: 15 } }
      )
    )

    expect(ai?.calls).toBe(1)
    expect(ai).not.toHaveProperty('costUsd')
  })

  test('a rejected call adds no cost', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      try {
        await generateText({
          model: wrapped(log, rejectingModel(), { prices }),
          prompt: 'x'
        })
      } catch {
        // The rejection is the case under test.
      }
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai?.errors).toBe(1)
    expect(lines[0]?.ai).not.toHaveProperty('costUsd')
  })

  test('a stream records the cost on its finish chunk', async () => {
    const log = mockLog()
    const { stream } = await aiMiddleware(log, {
      prices: { m: { input: 3, output: 15 } }
    }).wrapStream({
      doStream: () =>
        Promise.resolve({
          stream: simulateReadableStream({
            chunkDelayInMs: null,
            chunks: streamChunks,
            initialDelayInMs: null
          })
        }),
      model: { modelId: 'm', provider: 'p' }
    })

    await Array.fromAsync(stream)

    expect(lastMergedAI(log)?.costUsd).toBeCloseTo(0.000111, 12)
  })

  test('a stream that finishes interrupted carries the cost it counted', async () => {
    const log = mockLog()
    const { stream } = await aiMiddleware(log, {
      prices: { m: { input: 3, output: 15 } }
    }).wrapStream({
      doStream: () =>
        Promise.resolve({
          stream: simulateReadableStream({
            chunkDelayInMs: null,
            chunks: [
              ...streamChunks.slice(0, -1),
              {
                finishReason: { raw: undefined, unified: 'interrupted' },
                type: 'finish' as const,
                usage
              }
            ],
            initialDelayInMs: null
          })
        }),
      model: { modelId: 'm', provider: 'p' }
    })

    await Array.fromAsync(stream)

    const ai = lastMergedAI(log)
    expect(ai).toMatchObject({ errors: 1, finishReason: 'interrupted' })
    expect(ai?.costUsd).toBeCloseTo(0.000111, 12)
  })

  test('mergeAIMetrics sums a cost the caller computed', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', ({ log }) => {
      mergeAIMetrics(log, { costUsd: 0.25 })
      mergeAIMetrics(log, { costUsd: 0.5 })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai?.costUsd).toBeCloseTo(0.75, 12)
    expect(lines[0]?.ai?.calls).toBe(2)
  })
})

describe('aiMiddleware price table checks', () => {
  test.each([
    [
      'a string table',
      'cheap',
      'logixlysia: invalid aiMiddleware config — prices must be an object, got string'
    ],
    [
      'a null table',
      null,
      'logixlysia: invalid aiMiddleware config — prices must be an object, got null'
    ],
    [
      'an entry that is a number',
      { m: 3 },
      "logixlysia: invalid aiMiddleware config — prices['m'] must be an object, got number"
    ],
    [
      'a missing input rate',
      { m: { output: 1 } },
      "logixlysia: invalid aiMiddleware config — prices['m'].input must be a finite number at or above 0, got undefined"
    ],
    [
      'a negative rate',
      { m: { input: -1, output: 1 } },
      "logixlysia: invalid aiMiddleware config — prices['m'].input must be a finite number at or above 0, got -1"
    ],
    [
      'a NaN rate',
      { m: { input: Number.NaN, output: 1 } },
      "logixlysia: invalid aiMiddleware config — prices['m'].input must be a finite number at or above 0, got NaN"
    ],
    [
      'an infinite rate',
      { m: { input: 1, output: Number.POSITIVE_INFINITY } },
      "logixlysia: invalid aiMiddleware config — prices['m'].output must be a finite number at or above 0, got Infinity"
    ],
    [
      'a rate given as a string',
      { m: { input: 1, output: '2' } },
      "logixlysia: invalid aiMiddleware config — prices['m'].output must be a finite number at or above 0, got '2'"
    ],
    [
      'a negative cache rate',
      { m: { cacheRead: -0.5, input: 1, output: 1 } },
      "logixlysia: invalid aiMiddleware config — prices['m'].cacheRead must be a finite number at or above 0, got -0.5"
    ],
    [
      'an unknown rate name',
      { m: { cachedInput: 1, input: 1, output: 1 } },
      "logixlysia: invalid aiMiddleware config — prices['m'] has an unknown rate 'cachedInput'; the rates are input, output, cacheRead and cacheWrite"
    ]
  ])(
    'a bad table throws when the middleware is created: %s',
    (_label, table, message) => {
      expect(() => aiMiddleware(mockLog(), { prices: table } as never)).toThrow(
        message
      )
    }
  )

  test('accepts a valid table and zero rates', () => {
    expect(() =>
      aiMiddleware(mockLog(), {
        prices: { m: { cacheRead: 0, cacheWrite: 0, input: 0, output: 0 } }
      })
    ).not.toThrow()
    expect(() => aiMiddleware(mockLog(), { prices: {} })).not.toThrow()
    expect(() => aiMiddleware(mockLog())).not.toThrow()
  })

  test('a rate changed in the table is used by the next aiMiddleware call', async () => {
    const table = { 'mock-model': { input: 3, output: 15 } }
    const before = await lineAfter(log => callWith(log, mockModel(), table))
    table['mock-model'].input = 6
    const after = await lineAfter(log => callWith(log, mockModel(), table))

    expect(before?.costUsd).toBeCloseTo(0.000111, 12)
    expect(after?.costUsd).toBeCloseTo(0.000147, 12)
  })

  test('a bad rate added to a table that was checked before throws', () => {
    const table: Record<string, unknown> = { m: { input: 3, output: 15 } }
    expect(() =>
      aiMiddleware(mockLog(), { prices: table } as never)
    ).not.toThrow()
    table.m = { input: -5, output: 15 }
    expect(() => aiMiddleware(mockLog(), { prices: table } as never)).toThrow(
      "logixlysia: invalid aiMiddleware config — prices['m'].input must be a finite number at or above 0, got -5"
    )
  })
})
