import { describe, expect, mock, test } from 'bun:test'
import {
  generateText,
  jsonSchema,
  stepCountIs,
  streamText,
  tool,
  wrapLanguageModel
} from 'ai'
import type { LanguageModelMiddleware } from 'ai'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import { Elysia } from 'elysia'
import { logixlysia, useLogger } from '../../src'
import { aiMiddleware, mergeAIMetrics } from '../../src/ai'
import type { RequestScopedLogger } from '../../src/interfaces'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

interface CapturedLine {
  ai?: Record<string, unknown>
  level?: string
  message: string
  method?: string
  status?: number
  url?: string
}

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
    doStream: () =>
      Promise.resolve({
        stream: simulateReadableStream({
          chunkDelayInMs: 5,
          chunks: streamChunks,
          initialDelayInMs: 5
        })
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

const toolCall = (toolCallId: string, toolName: string) => ({
  input: JSON.stringify({ city: 'Bangkok' }),
  toolCallId,
  toolName,
  type: 'tool-call' as const
})

const toolCallsFinish = {
  finishReason: { raw: 'tool_use', unified: 'tool-calls' } as const,
  type: 'finish' as const,
  usage
}

const tools = {
  search: tool({
    execute: () => 'found',
    inputSchema: jsonSchema<{ city: string }>({ type: 'object' })
  }),
  weather: tool({
    execute: () => 'sunny',
    inputSchema: jsonSchema<{ city: string }>({ type: 'object' })
  })
}

// The first call asks for both tools; the call after their results answers.
const agentModel = (): MockLanguageModelV4 =>
  new MockLanguageModelV4({
    doGenerate: [
      {
        content: [toolCall('1', 'weather'), toolCall('2', 'search')],
        finishReason: toolCallsFinish.finishReason,
        usage,
        warnings: []
      },
      {
        content: [{ text: 'done', type: 'text' }],
        finishReason,
        usage,
        warnings: []
      }
    ],
    doStream: [
      {
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            { id: '1', toolName: 'weather', type: 'tool-input-start' as const },
            { delta: '{}', id: '1', type: 'tool-input-delta' as const },
            { id: '1', type: 'tool-input-end' as const },
            toolCall('1', 'weather'),
            toolCallsFinish
          ]
        })
      },
      { stream: simulateReadableStream({ chunks: streamChunks }) }
    ],
    modelId: 'agent-model',
    provider: 'mock-provider'
  })

const wrapped = (log: RequestScopedLogger, model = mockModel()) =>
  wrapLanguageModel({ middleware: aiMiddleware(log), model })

const capturingPlugin = (useAsyncLocalStorage = false) => {
  const lines: CapturedLine[] = []
  const plugin = logixlysia({
    config: {
      transports: [
        {
          log: (level, message, meta) => {
            const context = meta?.context as
              | { ai?: Record<string, unknown> }
              | undefined
            lines.push({
              ai: context?.ai,
              level,
              message,
              method: (meta?.request as { method?: string } | undefined)
                ?.method,
              status: meta?.status as number | undefined,
              url: (meta?.request as { url?: string } | undefined)?.url
            })
          }
        }
      ],
      useAsyncLocalStorage,
      useTransportsOnly: true
    }
  })
  return { lines, plugin }
}

const post = (path: string): Request =>
  new Request(`http://localhost${path}`, { method: 'POST' })

const rejectingModel = (): MockLanguageModelV4 =>
  new MockLanguageModelV4({
    doGenerate: () => Promise.reject(new Error('model down')),
    modelId: 'mock-model',
    provider: 'mock-provider'
  })

const mockLog = () => ({ info: mock(), mergeContext: mock(), warn: mock() })

const failedCallMessage = async (log: RequestScopedLogger): Promise<string> => {
  try {
    await generateText({ model: wrapped(log, rejectingModel()), prompt: 'x' })
    return 'unreachable'
  } catch (error) {
    return (error as Error).message
  }
}

// The tokens the rate counts, read back from the logged rate and times.
const ratedTokens = async (outputTokens: {
  reasoning: number | undefined
  total: number
}): Promise<number | undefined> => {
  const { lines, plugin } = capturingPlugin()
  const model = new MockLanguageModelV4({
    doStream: {
      stream: simulateReadableStream({
        chunkDelayInMs: 5,
        chunks: [
          ...streamChunks.slice(0, -1),
          {
            finishReason,
            type: 'finish' as const,
            usage: {
              ...usage,
              outputTokens: { text: undefined, ...outputTokens }
            }
          }
        ]
      })
    }
  })
  const app = new Elysia()
    .use(plugin)
    .post(
      '/',
      ({ log }) => streamText({ model: wrapped(log, model), prompt: 'x' }).text
    )
  await app.handle(post('/'))

  const ai = lines[0]?.ai as Record<string, number | undefined>
  expect(ai).toMatchObject({ outputTokens: outputTokens.total })
  const { msToFinish = 0, msToFirstChunk = 0, tokensPerSecond } = ai
  return tokensPerSecond === undefined
    ? undefined
    : (tokensPerSecond * (msToFinish - msToFirstChunk)) / 1000
}

describe('aiMiddleware', () => {
  test('generateText lands on the access line', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      const { text } = await generateText({
        model: wrapped(log),
        prompt: 'x'
      })
      return text
    })

    await app.handle(post('/'))

    expect(lines).toHaveLength(1)
    expect(lines[0]?.status).toBe(200)
    expect(lines[0]?.ai).toMatchObject({
      calls: 1,
      finishReason: 'stop',
      inputTokens: 12,
      model: 'mock-model',
      outputTokens: 5,
      provider: 'mock-provider',
      reasoningTokens: 1,
      totalTokens: 17
    })
    expect(lines[0]?.ai?.msToFinish).toBeGreaterThanOrEqual(0)
    expect(lines[0]?.ai?.msToFirstChunk).toBeUndefined()
  })

  test('two calls in one request sum', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      const model = wrapped(log)
      await generateText({ model, prompt: 'x' })
      await generateText({ model, prompt: 'y' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines).toHaveLength(1)
    expect(lines[0]?.ai).toMatchObject({
      calls: 2,
      inputTokens: 24,
      outputTokens: 10,
      totalTokens: 34
    })
  })

  test('calls through log and useLogger count together', async () => {
    const { lines, plugin } = capturingPlugin(true)
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log), prompt: 'x' })
      await generateText({ model: wrapped(useLogger()), prompt: 'y' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines).toHaveLength(1)
    expect(lines[0]?.ai).toMatchObject({ calls: 2, inputTokens: 24 })
  })

  test('a generator route lands on the access line', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia()
      .use(plugin)
      .post('/', async function* route({ log }) {
        const { textStream } = streamText({ model: wrapped(log), prompt: 'x' })
        for await (const delta of textStream) {
          yield delta
        }
      })

    const response = await app.handle(post('/'))
    await response.text()
    await waitFor(() => lines.length > 0)

    expect(lines).toHaveLength(1)
    expect(lines[0]?.status).toBe(200)
    expect(lines[0]?.ai).toMatchObject({ calls: 1, inputTokens: 12 })
    expect(lines[0]?.ai?.msToFirstChunk).toBeGreaterThan(0)
    expect(lines[0]?.ai?.tokensPerSecond).toBeGreaterThan(0)
  })

  test('tokensPerSecond leaves out the reasoning tokens', async () => {
    expect(await ratedTokens({ reasoning: 2000, total: 2020 })).toBeCloseTo(20)
  })

  test.each([undefined, 0])(
    'tokensPerSecond counts every token with reasoning %p',
    async reasoning => {
      expect(await ratedTokens({ reasoning, total: 20 })).toBeCloseTo(20)
    }
  )

  test.each([20, 25])(
    'tokensPerSecond is left out with %d reasoning tokens of 20',
    async reasoning => {
      expect(await ratedTokens({ reasoning, total: 20 })).toBeUndefined()
    }
  )

  test('a custom log first leaves the usage on the access line', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      log.info('calling')
      await generateText({ model: wrapped(log), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines.map(line => line.message)).toEqual(['calling', ''])
    expect(lines[0]?.ai).toBeUndefined()
    expect(lines[1]?.status).toBe(200)
    expect(lines[1]?.ai).toMatchObject({ calls: 1, inputTokens: 12 })
  })

  test('toTextStreamResponse writes the usage after the access line', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia()
      .use(plugin)
      .post('/', ({ log }) =>
        streamText({ model: wrapped(log), prompt: 'x' }).toTextStreamResponse()
      )

    const response = await app.handle(post('/'))
    const text = await response.text()
    await waitFor(() => lines.length > 1)

    expect(text).toBe('hello')
    expect(lines).toHaveLength(2)
    expect(lines[0]?.status).toBe(200)
    expect(lines[0]?.ai).toBeUndefined()
    expect(lines[1]?.message).toBe('ai call finished')
    expect(lines[1]?.ai).toMatchObject({
      calls: 1,
      inputTokens: 12,
      outputTokens: 5
    })
  })

  test('toUIMessageStreamResponse writes the usage on the access line', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', ({ log }) =>
      streamText({
        model: wrapped(log),
        prompt: 'x'
      }).toUIMessageStreamResponse()
    )

    const response = await app.handle(post('/'))
    await response.text()
    await waitFor(() => lines.length > 0)
    await sleep(30)

    expect(lines).toHaveLength(1)
    expect(lines[0]?.status).toBe(200)
    expect(lines[0]?.message).toBe('')
    expect(lines[0]?.ai).toMatchObject({
      calls: 1,
      inputTokens: 12,
      outputTokens: 5
    })
  })

  test('a job that logs first reports usage only on its JOB line', async () => {
    const { lines, plugin } = capturingPlugin()

    await plugin.runJob('nightly', async log => {
      log.info('starting')
      await generateText({ model: wrapped(log), prompt: 'x' })
    })

    expect(lines.map(line => line.message)).toEqual(['starting', ''])
    const withUsage = lines.filter(line => line.ai !== undefined)
    expect(withUsage).toHaveLength(1)
    expect(withUsage[0]?.method).toBe('JOB')
    expect(withUsage[0]?.ai).toMatchObject({ calls: 1, inputTokens: 12 })
  })

  test('a call that outlives its job writes its own line', async () => {
    const { lines, plugin } = capturingPlugin()
    let jobLog: RequestScopedLogger | undefined
    await plugin.runJob('nightly', log => {
      jobLog = log
    })
    if (!jobLog) {
      throw new Error('the job never ran')
    }

    await generateText({ model: wrapped(jobLog), prompt: 'x' })

    expect(lines).toHaveLength(2)
    expect(lines[0]?.ai).toBeUndefined()
    expect(lines[1]?.message).toBe('ai call finished')
    expect(lines[1]?.ai).toMatchObject({ calls: 1, inputTokens: 12 })
  })

  test('a stream reaches the caller unchanged', async () => {
    const log = mockLog()
    const { stream } = await aiMiddleware(log).wrapStream({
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

    expect(await Array.fromAsync(stream)).toEqual(streamChunks)
    expect(log.mergeContext).toHaveBeenCalledTimes(1)
  })

  test('a stream with no finish chunk is recorded as a failure', async () => {
    const log = mockLog()
    const { stream } = await aiMiddleware(log).wrapStream({
      doStream: () =>
        Promise.resolve({
          stream: simulateReadableStream({
            chunkDelayInMs: null,
            chunks: streamChunks.slice(0, -1),
            initialDelayInMs: null
          })
        }),
      model: { modelId: 'm', provider: 'p' }
    })

    await Array.fromAsync(stream)

    expect(log.mergeContext).toHaveBeenCalledTimes(1)
    expect(log.mergeContext).toHaveBeenCalledWith({
      ai: expect.objectContaining({
        calls: 1,
        errors: 1,
        finishReason: 'error'
      })
    })
  })

  test('a rejected doStream reaches the caller and is recorded', async () => {
    const log = mockLog()

    const call = aiMiddleware(log).wrapStream({
      doStream: () => Promise.reject(new Error('401')),
      model: { modelId: 'm', provider: 'p' }
    })

    await expect(call).rejects.toThrow('401')
    expect(log.mergeContext).toHaveBeenCalledWith({
      ai: expect.objectContaining({ errors: 1 })
    })
  })

  test('an error part with no finish is recorded as a failure and the part reaches the caller', async () => {
    const log = mockLog()
    const chunks = [
      { type: 'stream-start' as const, warnings: [] },
      { error: new Error('overloaded'), type: 'error' as const }
    ]
    const { stream } = await aiMiddleware(log).wrapStream({
      doStream: () =>
        Promise.resolve({
          stream: simulateReadableStream({
            chunkDelayInMs: null,
            chunks,
            initialDelayInMs: null
          })
        }),
      model: { modelId: 'm', provider: 'p' }
    })

    expect(await Array.fromAsync(stream)).toEqual(chunks)
    expect(log.mergeContext).toHaveBeenCalledWith({
      ai: expect.objectContaining({ errors: 1, finishReason: 'error' })
    })
  })

  test('a source stream that fails mid-way is recorded and the failure reaches the caller', async () => {
    const log = mockLog()
    const { stream } = await aiMiddleware(log).wrapStream({
      doStream: () =>
        Promise.resolve({
          stream: new ReadableStream({
            start: controller => {
              for (const chunk of streamChunks.slice(0, 3)) {
                controller.enqueue(chunk)
              }
              controller.error(new Error('socket hang up'))
            }
          })
        }),
      model: { modelId: 'm', provider: 'p' }
    })

    await expect(Array.fromAsync(stream)).rejects.toThrow('socket hang up')
    expect(log.mergeContext).toHaveBeenCalledWith({
      ai: expect.objectContaining({ errors: 1 })
    })
  })

  test('a stream the client cancels mid-way records nothing', async () => {
    const log = mockLog()
    const readWaiting: PromiseWithResolvers<void> = Promise.withResolvers()
    const { stream } = await aiMiddleware(log).wrapStream({
      doStream: () =>
        Promise.resolve({
          // With highWaterMark 0, pull runs only while a read is waiting.
          stream: new ReadableStream(
            {
              pull: () => {
                readWaiting.resolve()
              },
              start: controller => {
                controller.enqueue(streamChunks[0])
              }
            },
            { highWaterMark: 0 }
          )
        }),
      model: { modelId: 'm', provider: 'p' }
    })
    const reader = stream.getReader()

    await reader.read()
    await readWaiting.promise
    await reader.cancel(new Error('client went away'))

    expect(log.mergeContext).not.toHaveBeenCalled()
  })

  test('a stream the client cancels after the finish chunk records the call', async () => {
    const log = mockLog()
    const { stream } = await aiMiddleware(log).wrapStream({
      doStream: () =>
        Promise.resolve({
          // The source never closes, so only the cancel can end the call.
          stream: new ReadableStream({
            start: controller => {
              controller.enqueue(streamChunks.at(-1))
            }
          })
        }),
      model: { modelId: 'm', provider: 'p' }
    })
    const reader = stream.getReader()

    const first = await reader.read()
    expect(first.value?.type).toBe('finish')
    await reader.cancel()

    expect(log.mergeContext).toHaveBeenCalledTimes(1)
    expect(log.mergeContext).toHaveBeenCalledWith({
      ai: expect.objectContaining({
        calls: 1,
        finishReason: 'stop',
        inputTokens: 12,
        outputTokens: 5,
        totalTokens: 17
      })
    })
  })

  test('fits LanguageModelMiddleware, whatever fields the log is typed with', () => {
    const log: RequestScopedLogger<{ cartId: string }> = {
      debug: mock(),
      discard: mock(),
      error: mock(),
      fork: mock(),
      info: mock(),
      mergeContext: mock(),
      warn: mock()
    }

    const middleware: LanguageModelMiddleware = aiMiddleware(log)

    expect(middleware.wrapGenerate).toBeFunction()
    expect(middleware.wrapStream).toBeFunction()
  })

  test('a rejected model call reaches the caller and is recorded as a failure', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia()
      .use(plugin)
      .post('/', ({ log }) => failedCallMessage(log))

    const response = await app.handle(post('/'))

    expect(await response.text()).toBe('model down')
    expect(lines[0]?.ai).toMatchObject({
      calls: 1,
      errors: 1,
      finishReason: 'error',
      model: 'mock-model',
      provider: 'mock-provider'
    })
    expect(lines[0]?.ai?.msToFinish).toBeGreaterThanOrEqual(0)
  })

  test('a failed call then a successful one give calls 2, errors 1, finishReason stop', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      const failure = await failedCallMessage(log)
      await generateText({ model: wrapped(log), prompt: 'y' })
      return failure
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toMatchObject({
      calls: 2,
      errors: 1,
      finishReason: 'stop',
      inputTokens: 12
    })
  })

  test('a failure after a custom line is counted on the access line', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', ({ log }) => {
      log.info('calling')
      return failedCallMessage(log)
    })

    await app.handle(post('/'))

    expect(lines.map(line => line.message)).toEqual(['calling', ''])
    expect(lines[1]?.status).toBe(200)
    expect(lines[1]?.ai?.errors).toBe(1)
  })

  test('a finish with reason error counts as an error', async () => {
    const { lines, plugin } = capturingPlugin()
    const model = new MockLanguageModelV4({
      doGenerate: () =>
        Promise.resolve({
          content: [],
          finishReason: { raw: 'error', unified: 'error' },
          usage,
          warnings: []
        })
    })
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log, model), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toMatchObject({
      calls: 1,
      errors: 1,
      finishReason: 'error',
      inputTokens: 12
    })
  })

  test('a stream that finishes with reason interrupted counts as an error', async () => {
    const log = mockLog()
    const { stream } = await aiMiddleware(log).wrapStream({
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

    expect(log.mergeContext).toHaveBeenCalledWith({
      ai: expect.objectContaining({
        calls: 1,
        errors: 1,
        finishReason: 'interrupted'
      })
    })
  })

  test('a generate call that finishes with reason interrupted counts as an error', async () => {
    const { lines, plugin } = capturingPlugin()
    const model = new MockLanguageModelV4({
      doGenerate: () =>
        Promise.resolve({
          content: [],
          finishReason: { raw: undefined, unified: 'interrupted' },
          usage,
          warnings: []
        })
    })
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log, model), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toMatchObject({
      calls: 1,
      errors: 1,
      finishReason: 'interrupted'
    })
  })

  test('a finish with reason length is not an error', async () => {
    const { lines, plugin } = capturingPlugin()
    const model = new MockLanguageModelV4({
      doGenerate: () =>
        Promise.resolve({
          content: [],
          finishReason: { raw: 'length', unified: 'length' },
          usage,
          warnings: []
        })
    })
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log, model), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toMatchObject({ calls: 1, finishReason: 'length' })
    expect(lines[0]?.ai).not.toHaveProperty('errors')
  })

  test('a call records the tokens read from and written to the prompt cache', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log, cachedModel()), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toMatchObject({
      cacheReadTokens: 900,
      cacheWriteTokens: 100,
      inputTokens: 1200
    })
  })

  test('cache tokens of two calls in one request sum', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      const model = wrapped(log, cachedModel())
      await generateText({ model, prompt: 'x' })
      await generateText({ model, prompt: 'y' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toMatchObject({
      cacheReadTokens: 1800,
      cacheWriteTokens: 200
    })
  })

  test('a provider that reports no cache tokens adds no cache fields', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    const ai = lines[0]?.ai ?? {}
    expect('cacheReadTokens' in ai).toBe(false)
    expect('cacheWriteTokens' in ai).toBe(false)
  })

  test('a usage with no cache keys still records the input tokens', async () => {
    const { lines, plugin } = capturingPlugin()
    const model = modelReporting({
      inputTokens: { total: 12 },
      outputTokens: { reasoning: undefined, total: 5 }
    })
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log, model), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    const ai = lines[0]?.ai ?? {}
    expect(ai.inputTokens).toBe(12)
    expect('cacheReadTokens' in ai).toBe(false)
    expect('cacheWriteTokens' in ai).toBe(false)
  })

  test('a cache count that is not a number is not recorded', async () => {
    const { lines, plugin } = capturingPlugin()
    const model = modelReporting({
      inputTokens: { cacheRead: '900', cacheWrite: 100, total: 1200 },
      outputTokens: { reasoning: undefined, total: 5 }
    })
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log, model), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    const ai = lines[0]?.ai ?? {}
    expect('cacheReadTokens' in ai).toBe(false)
    expect(ai.cacheWriteTokens).toBe(100)
  })

  test('a failure while recording leaves the model call intact', async () => {
    const log = {
      info: mock(),
      mergeContext: () => {
        throw new Error('sink down')
      },
      warn: mock()
    }

    const { text } = await generateText({
      model: wrapLanguageModel({
        middleware: aiMiddleware(log),
        model: mockModel()
      }),
      prompt: 'x'
    })

    expect(text).toBe('hi')
  })

  test('a tool loop records each step as a call and the tools the model asked for', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      const { text } = await generateText({
        model: wrapped(log, agentModel()),
        prompt: 'x',
        stopWhen: stepCountIs(3),
        tools
      })
      return text
    })

    const response = await app.handle(post('/'))

    expect(await response.text()).toBe('done')
    expect(lines).toHaveLength(1)
    expect(lines[0]?.ai).toMatchObject({
      calls: 2,
      finishReason: 'stop',
      toolCalls: ['weather', 'search']
    })
    expect(JSON.stringify(lines)).not.toContain('Bangkok')
  })

  test('a streamed tool loop records the tool once per call', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia()
      .use(plugin)
      .post('/', async function* route({ log }) {
        const { textStream } = streamText({
          model: wrapped(log, agentModel()),
          prompt: 'x',
          stopWhen: stepCountIs(3),
          tools
        })
        for await (const delta of textStream) {
          yield delta
        }
      })

    const response = await app.handle(post('/'))
    expect(await response.text()).toBe('hello')
    await waitFor(() => lines.length > 0)

    expect(lines).toHaveLength(1)
    expect(lines[0]?.ai).toMatchObject({ calls: 2, toolCalls: ['weather'] })
    expect(JSON.stringify(lines)).not.toContain('Bangkok')
  })

  test('a stream that fails after a tool call records the tool with the failure', async () => {
    const log = mockLog()
    const { stream } = await aiMiddleware(log).wrapStream({
      doStream: () =>
        Promise.resolve({
          // The failure comes on the read after the tool call was read.
          stream: new ReadableStream(
            {
              pull: controller => {
                controller.error(new Error('socket hang up'))
              },
              start: controller => {
                controller.enqueue(toolCall('1', 'weather'))
              }
            },
            { highWaterMark: 0 }
          )
        }),
      model: { modelId: 'm', provider: 'p' }
    })

    await expect(Array.fromAsync(stream)).rejects.toThrow('socket hang up')
    expect(log.mergeContext).toHaveBeenCalledWith({
      ai: expect.objectContaining({ errors: 1, toolCalls: ['weather'] })
    })
  })

  test('a call with no tool calls adds no toolCalls', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({ model: wrapped(log), prompt: 'x' })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toMatchObject({ calls: 1 })
    expect(lines[0]?.ai).not.toHaveProperty('toolCalls')
  })

  test('a model built once with useLogger records each call on its own request', async () => {
    const shared = wrapLanguageModel({
      middleware: aiMiddleware(useLogger),
      model: mockModel()
    })
    const { lines, plugin } = capturingPlugin(true)
    const app = new Elysia()
      .use(plugin)
      .post('/a', async () => {
        const { text } = await generateText({ model: shared, prompt: 'x' })
        return text
      })
      .post('/b', async () => {
        await generateText({ model: shared, prompt: 'x' })
        await generateText({ model: shared, prompt: 'y' })
        return 'ok'
      })

    await Promise.all([app.handle(post('/a')), app.handle(post('/b'))])

    expect(lines).toHaveLength(2)
    const lineFor = (path: string) =>
      lines.find(line => line.url?.endsWith(path))
    expect(lineFor('/a')?.ai).toMatchObject({ calls: 1, inputTokens: 12 })
    expect(lineFor('/b')?.ai).toMatchObject({ calls: 2, inputTokens: 24 })
  })

  test('a stream from a shared model lands on its request', async () => {
    const shared = wrapLanguageModel({
      middleware: aiMiddleware(useLogger),
      model: mockModel()
    })
    const { lines, plugin } = capturingPlugin(true)
    const app = new Elysia().use(plugin).post('/', async function* route() {
      const { textStream } = streamText({ model: shared, prompt: 'x' })
      for await (const delta of textStream) {
        yield delta
      }
    })

    const response = await app.handle(post('/'))
    await response.text()
    await waitFor(() => lines.length > 0)

    expect(lines).toHaveLength(1)
    expect(lines[0]?.ai).toMatchObject({ calls: 1 })
    expect(lines[0]?.ai?.msToFirstChunk).toBeGreaterThan(0)
  })

  test('a resolver is called on every model call', async () => {
    const logs: ReturnType<typeof mockLog>[] = []
    const resolve = mock(() => {
      const log = mockLog()
      logs.push(log)
      return log
    })
    const model = wrapLanguageModel({
      middleware: aiMiddleware(resolve),
      model: mockModel()
    })

    await generateText({ model, prompt: 'x' })
    await generateText({ model, prompt: 'y' })

    expect(resolve).toHaveBeenCalledTimes(2)
    expect(logs).toHaveLength(2)
    for (const log of logs) {
      expect(log.mergeContext).toHaveBeenCalled()
    }
  })

  test('a resolver that throws leaves the model call intact', async () => {
    const model = wrapLanguageModel({
      middleware: aiMiddleware(() => {
        throw new Error('no logger')
      }),
      model: mockModel()
    })

    const { text } = await generateText({ model, prompt: 'x' })

    expect(text).toBe('hi')
  })

  test('a resolver outside a request records nothing and fails nothing', async () => {
    const model = wrapLanguageModel({
      middleware: aiMiddleware(useLogger),
      model: mockModel()
    })

    const { text } = await generateText({ model, prompt: 'x' })

    expect(text).toBe('hi')
  })

  test('calls outside a request keep no totals between them', async () => {
    const middleware = aiMiddleware(useLogger)
    const call = () =>
      middleware.wrapGenerate({
        doGenerate: () =>
          Promise.resolve({
            content: [{ toolName: 'search', type: 'tool-call' }],
            finishReason,
            usage
          }),
        model: { modelId: 'mock-model', provider: 'mock-provider' }
      })
    await Promise.all(Array.from({ length: 2000 }, call))

    const noop = useLogger()
    const original = noop.mergeContext
    const mergeContext = mock()
    noop.mergeContext = mergeContext
    try {
      await call()
    } finally {
      noop.mergeContext = original
    }

    expect(mergeContext.mock.calls[0]?.[0]?.ai).toMatchObject({
      calls: 1,
      toolCalls: ['search']
    })
  })
})

describe('mergeAIMetrics', () => {
  test('takes the handler log and reaches the access line', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', ({ log }) => {
      mergeAIMetrics(log, { inputTokens: 3, model: 'a' })
      mergeAIMetrics(log, { inputTokens: 4, model: 'b' })
      mergeAIMetrics(log, {})
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines).toHaveLength(1)
    expect(lines[0]?.ai).toEqual({ calls: 2, inputTokens: 7, model: 'b' })
  })

  test('adds up the cache token counts', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', ({ log }) => {
      mergeAIMetrics(log, { cacheReadTokens: 5 })
      mergeAIMetrics(log, { cacheReadTokens: 5 })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toEqual({ cacheReadTokens: 10, calls: 2 })
  })

  test('appends the tool calls in order and keeps only names', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', ({ log }) => {
      mergeAIMetrics(log, { toolCalls: ['weather'] })
      mergeAIMetrics(log, {
        toolCalls: ['search', 42, 'weather'] as unknown as string[]
      })
      mergeAIMetrics(log, { toolCalls: [] })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toEqual({
      calls: 3,
      toolCalls: ['weather', 'search', 'weather']
    })
  })

  test('still takes store.logger with the request', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia().use(plugin).post('/', ({ request, store }) => {
      mergeAIMetrics(store.logger, request, { inputTokens: 3 })
      return 'ok'
    })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toEqual({ calls: 1, inputTokens: 3 })
  })

  test('adds what log and store.logger record in one request', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia()
      .use(plugin)
      .post('/', ({ log, request, store }) => {
        mergeAIMetrics(log, { inputTokens: 5 })
        mergeAIMetrics(store.logger, request, { inputTokens: 7 })
        return 'ok'
      })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toEqual({ calls: 2, inputTokens: 12 })
  })

  test('adds them in the other order too', async () => {
    const { lines, plugin } = capturingPlugin()
    const app = new Elysia()
      .use(plugin)
      .post('/', ({ log, request, store }) => {
        mergeAIMetrics(store.logger, request, { inputTokens: 7 })
        mergeAIMetrics(log, { inputTokens: 5 })
        return 'ok'
      })

    await app.handle(post('/'))

    expect(lines[0]?.ai).toEqual({ calls: 2, inputTokens: 12 })
  })

  test('keeps the totals of an app a request is forwarded to apart, through log', async () => {
    const outerCapture = capturingPlugin()
    const innerCapture = capturingPlugin()
    const inner = new Elysia().use(innerCapture.plugin).post('/', ({ log }) => {
      mergeAIMetrics(log, { inputTokens: 7 })
      return 'ok'
    })
    const outer = new Elysia()
      .use(outerCapture.plugin)
      .post('/', ({ log, request }) => {
        mergeAIMetrics(log, { inputTokens: 5 })
        return inner.handle(request)
      })

    await outer.handle(post('/'))

    expect(innerCapture.lines[0]?.ai).toEqual({ calls: 1, inputTokens: 7 })
    expect(outerCapture.lines[0]?.ai).toEqual({ calls: 1, inputTokens: 5 })
  })

  test('keeps them apart through store.logger too', async () => {
    const outerCapture = capturingPlugin()
    const innerCapture = capturingPlugin()
    const inner = new Elysia()
      .use(innerCapture.plugin)
      .post('/', ({ request, store }) => {
        mergeAIMetrics(store.logger, request, { inputTokens: 7 })
        return 'ok'
      })
    const outer = new Elysia()
      .use(outerCapture.plugin)
      .post('/', ({ request, store }) => {
        mergeAIMetrics(store.logger, request, { inputTokens: 5 })
        return inner.handle(request)
      })

    await outer.handle(post('/'))

    expect(innerCapture.lines[0]?.ai).toEqual({ calls: 1, inputTokens: 7 })
    expect(outerCapture.lines[0]?.ai).toEqual({ calls: 1, inputTokens: 5 })
  })
})
