import { describe, expect, test } from 'bun:test'
import {
  embed,
  embedMany,
  generateText,
  jsonSchema,
  stepCountIs,
  streamText,
  tool,
  wrapLanguageModel
} from 'ai'
import type { TelemetryOptions } from 'ai'
import {
  MockEmbeddingModelV4,
  MockLanguageModelV4,
  simulateReadableStream
} from 'ai/test'
import { Elysia } from 'elysia'
import { logixlysia, useLogger } from '../../src'
import { aiMiddleware, aiTelemetry } from '../../src/ai'
import type { AIToolRun } from '../../src/ai'
import type { Options } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'

const usage = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 12, total: 12 },
  outputTokens: { reasoning: 0, text: 4, total: 4 }
}
const stop = { raw: 'stop', unified: 'stop' } as const
const toolUse = { raw: 'tool_use', unified: 'tool-calls' } as const

const toolCall = (toolCallId: string, toolName: string) => ({
  input: JSON.stringify({ city: 'Bangkok' }),
  toolCallId,
  toolName,
  type: 'tool-call' as const
})

const city = jsonSchema<{ city: string }>({ type: 'object' })
const tools = {
  boom: tool({
    execute: (): string => {
      throw new TypeError('no account for ada@example.com')
    },
    inputSchema: city
  }),
  slow: tool({
    execute: async () => {
      await Bun.sleep(40)
      return 'secret output'
    },
    inputSchema: city
  })
}

// The first call asks for both tools; the call after their results answers.
const agentModel = (): MockLanguageModelV4 =>
  new MockLanguageModelV4({
    doGenerate: [
      {
        content: [toolCall('1', 'slow'), toolCall('2', 'boom')],
        finishReason: toolUse,
        usage,
        warnings: []
      },
      {
        content: [{ text: 'done', type: 'text' }],
        finishReason: stop,
        usage,
        warnings: []
      }
    ],
    doStream: [
      {
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            toolCall('1', 'slow'),
            toolCall('2', 'boom'),
            { finishReason: toolUse, type: 'finish' as const, usage }
          ]
        })
      },
      {
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start' as const, warnings: [] },
            { id: '1', type: 'text-start' as const },
            { delta: 'done', id: '1', type: 'text-delta' as const },
            { id: '1', type: 'text-end' as const },
            { finishReason: stop, type: 'finish' as const, usage }
          ]
        })
      }
    ]
  })

const embeddingModel = (): MockEmbeddingModelV4 =>
  new MockEmbeddingModelV4({
    doEmbed: ({ values }) =>
      Promise.resolve({
        embeddings: values.map(() => [0.1, 0.2]),
        usage: { tokens: 7 },
        warnings: []
      }),
    maxEmbeddingsPerCall: 2
  })

const throwing = (): never => {
  throw new Error('sink down')
}

const capture = (config: Options['config'] = {}) => {
  const memory = createMemoryTransport()
  const plugin = logixlysia({
    config: { ...config, transports: [memory], useTransportsOnly: true }
  })
  return { memory, plugin }
}

const post = (): Request => new Request('http://localhost/', { method: 'POST' })

describe('aiTelemetry', () => {
  test('records each tool with its duration and outcome next to the tools the model asked for', async () => {
    const { memory, plugin } = capture()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      const { text } = await generateText({
        model: wrapLanguageModel({
          middleware: aiMiddleware(log),
          model: agentModel()
        }),
        prompt: 'x',
        stopWhen: stepCountIs(3),
        telemetry: { integrations: [aiTelemetry(log)] },
        tools
      })
      return text
    })

    const response = await app.handle(post())

    expect(await response.text()).toBe('done')
    expect(memory.records).toHaveLength(1)
    const ai = memory.records[0]?.context.ai as Record<string, unknown>
    expect(ai).toMatchObject({ calls: 2, toolCalls: ['slow', 'boom'] })
    const runs = ai.tools as Record<string, unknown>[]
    const byName = new Map(runs.map(run => [run.name, run]))
    expect(runs).toHaveLength(2)
    expect(byName.get('slow')).toEqual({
      durationMs: expect.any(Number),
      name: 'slow',
      ok: true
    })
    expect(byName.get('slow')?.durationMs).toBeGreaterThanOrEqual(35)
    expect(byName.get('boom')).toEqual({
      durationMs: expect.any(Number),
      error: { message: 'no account for ada@example.com', name: 'TypeError' },
      name: 'boom',
      ok: false
    })
    const line = JSON.stringify(memory.records)
    expect(line).not.toContain('Bangkok')
    expect(line).not.toContain('secret output')
  })

  test('a failed tool has no error when the SDK holds its output back', async () => {
    const { memory, plugin } = capture()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({
        model: agentModel(),
        prompt: 'x',
        stopWhen: stepCountIs(3),
        telemetry: { integrations: [aiTelemetry(log)], recordOutputs: false },
        tools
      })
      return 'ok'
    })

    await app.handle(post())

    const ai = memory.records[0]?.context.ai as { tools: AIToolRun[] }
    expect(ai.tools.find(run => run.name === 'boom')).toEqual({
      durationMs: expect.any(Number),
      name: 'boom',
      ok: false
    })
  })

  test('keeps a failed tool whose thrown value has no text form', async () => {
    const { memory, plugin } = capture()
    const app = new Elysia().use(plugin).post('/', ({ log }) => {
      aiTelemetry(log).onToolExecutionEnd({
        toolCall: { toolName: 'odd' },
        toolExecutionMs: 1,
        toolOutput: { error: Object.create(null), type: 'tool-error' }
      })
      return 'ok'
    })

    await app.handle(post())

    expect(memory.records[0]?.context.ai).toEqual({
      calls: 0,
      tools: [{ durationMs: 1, name: 'odd', ok: false }]
    })
  })

  test('a tool error goes through autoRedact like the rest of the context', async () => {
    const { memory, plugin } = capture({ autoRedact: true })
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      await generateText({
        model: agentModel(),
        prompt: 'x',
        stopWhen: stepCountIs(3),
        telemetry: { integrations: [aiTelemetry(log)] },
        tools
      })
      return 'ok'
    })

    await app.handle(post())

    const line = JSON.stringify(memory.records)
    expect(line).toContain('"name":"boom"')
    expect(line).not.toContain('ada@example.com')
  })

  test('adds every embedding call’s tokens without counting a model call', async () => {
    const { memory, plugin } = capture()
    const app = new Elysia().use(plugin).post('/', async ({ log }) => {
      const telemetry = { integrations: [aiTelemetry(log)] }
      const model = embeddingModel()
      await embed({ model, telemetry, value: 'a' })
      // Three values at two per call make two embedding calls.
      await embedMany({ model, telemetry, values: ['b', 'c', 'd'] })
      return 'ok'
    })

    await app.handle(post())

    expect(memory.records[0]?.context.ai).toEqual({
      calls: 0,
      embeddingTokens: 21
    })
  })

  test('a resolver records on the request that made the call', async () => {
    const telemetry = { integrations: [aiTelemetry(useLogger)] }
    const { memory, plugin } = capture({ useAsyncLocalStorage: true })
    const app = new Elysia().use(plugin).post('/', async () => {
      await embed({ model: embeddingModel(), telemetry, value: 'a' })
      return 'ok'
    })

    await app.handle(post())

    expect(memory.records[0]?.context.ai).toMatchObject({
      embeddingTokens: 7
    })
  })

  test('tools run outside a request keep no totals between them', () => {
    const telemetry = aiTelemetry(useLogger)
    const run = () =>
      telemetry.onToolExecutionEnd({
        toolCall: { toolName: 'slow' },
        toolExecutionMs: 1,
        toolOutput: { type: 'tool-result' }
      })
    for (let index = 0; index < 2000; index += 1) {
      run()
    }

    const noop = useLogger()
    const original = noop.mergeContext
    const merged: unknown[] = []
    noop.mergeContext = partial => {
      merged.push(partial)
    }
    try {
      run()
    } finally {
      noop.mergeContext = original
    }

    expect(merged).toEqual([
      {
        ai: {
          calls: 0,
          tools: [{ durationMs: 1, name: 'slow', ok: true }]
        }
      }
    ])
  })

  test('a logger or resolver that throws fails neither the tool nor the call', async () => {
    const integrations = [
      aiTelemetry({ info: throwing, mergeContext: throwing, warn: throwing }),
      aiTelemetry(throwing)
    ]

    const { text } = await generateText({
      model: agentModel(),
      prompt: 'x',
      stopWhen: stepCountIs(3),
      telemetry: { integrations },
      tools
    })
    const { embedding } = await embed({
      model: embeddingModel(),
      telemetry: { integrations },
      value: 'a'
    })

    expect(text).toBe('done')
    expect(embedding).toEqual([0.1, 0.2])
    // The SDK may swallow a throwing integration itself; these must not throw.
    for (const integration of integrations) {
      expect(() =>
        integration.onToolExecutionEnd({
          toolCall: { toolName: 'slow' },
          toolExecutionMs: 1,
          toolOutput: { type: 'tool-result' }
        })
      ).not.toThrow()
      expect(() =>
        integration.onEmbedEnd({ usage: { tokens: 1 } })
      ).not.toThrow()
    }
  })

  test('after the line is written, a tool rides on the next model call’s line', async () => {
    const { memory, plugin } = capture()
    const app = new Elysia().use(plugin).post('/', ({ log }) =>
      streamText({
        model: wrapLanguageModel({
          middleware: aiMiddleware(log),
          model: agentModel()
        }),
        prompt: 'x',
        stopWhen: stepCountIs(3),
        telemetry: { integrations: [aiTelemetry(log)] },
        tools
      }).toTextStreamResponse()
    )

    const response = await app.handle(post())
    expect(await response.text()).toBe('done')
    await memory.waitFor(
      record => (record.context.ai as { calls?: number })?.calls === 2
    )
    await Bun.sleep(30)

    // The access line, then one line per model call and none per tool.
    expect(memory.records.map(record => record.message)).toEqual([
      '',
      'ai call finished',
      'ai call finished'
    ])
    expect(memory.records[1]?.context.ai).not.toHaveProperty('tools')
    const last = memory.records[2]?.context.ai as {
      calls: number
      tools: { name: string }[]
    }
    expect(last.calls).toBe(2)
    expect(last.tools.map(run => run.name).toSorted()).toEqual(['boom', 'slow'])
  })

  test('an embedding call after the line is written writes its own line', async () => {
    const { memory, plugin } = capture()
    let pending: Promise<unknown> | undefined
    const app = new Elysia().use(plugin).post('/', ({ log }) => {
      pending = Bun.sleep(5).then(() =>
        embed({
          model: embeddingModel(),
          telemetry: { integrations: [aiTelemetry(log)] },
          value: 'a'
        })
      )
      return 'ok'
    })

    await app.handle(post())
    await pending

    expect(memory.records.map(record => record.message)).toEqual([
      '',
      'ai call finished'
    ])
    expect(memory.records[1]?.context.ai).toEqual({
      calls: 0,
      embeddingTokens: 7
    })
  })

  test('fits telemetry.integrations without a cast', () => {
    const integrations: TelemetryOptions['integrations'] = [
      aiTelemetry(useLogger)
    ]

    expect(integrations).toHaveLength(1)
  })
})
