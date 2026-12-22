import { LINE_SETTLED } from './context/line-settled'
import { REQUEST_LOGGER } from './context/request-logger'
import { WRITES_NOTHING } from './context/writes-nothing'
import type { Logger, RequestScopedLogger } from './interfaces'
import { isRecord } from './utils/is-record'

/** One tool execution, as `aiTelemetry` records it. */
export interface AIToolRun {
  durationMs: number
  /** The error's name and message, when the tool threw. */
  error?: { message: string; name: string }
  name: string
  ok: boolean
}

export interface AIMetrics {
  /** Part of `inputTokens`: the tokens the provider read from its prompt cache. */
  cacheReadTokens?: number
  /** Part of `inputTokens`: the tokens the provider wrote to its prompt cache. */
  cacheWriteTokens?: number
  calls?: number
  /**
   * Estimated cost in US dollars, summed over the request's calls. The
   * middleware sets it when its `prices` table has the call's model.
   */
  costUsd?: number
  /** Tokens the request's embedding calls used, from `aiTelemetry`. */
  embeddingTokens?: number
  /**
   * Calls that failed: the call rejected, its stream failed or ended without
   * a finish, or its finish reason was `error` or `interrupted`.
   */
  errors?: number
  finishReason?: string
  inputTokens?: number
  model?: string
  msToFinish?: number
  msToFirstChunk?: number
  outputTokens?: number
  provider?: string
  reasoningTokens?: number
  tokensPerSecond?: number
  /**
   * The tools the model asked to call, one name per tool call, in order,
   * appended over the request's calls. Tool inputs and outputs are not
   * recorded.
   */
  toolCalls?: string[]
  /**
   * Each tool execution with its duration and outcome, in the order they
   * ended, from `aiTelemetry`. Tool inputs and outputs are not recorded.
   */
  tools?: AIToolRun[]
  totalTokens?: number
}

type IsEntry = (entry: unknown) => boolean

const isName: IsEntry = entry => typeof entry === 'string'

const isToolRun: IsEntry = entry =>
  typeof entry === 'object' &&
  entry !== null &&
  typeof (entry as { name?: unknown }).name === 'string'

// A list field is appended, keeping only the entries its check accepts.
const COMBINE: Record<keyof AIMetrics, 'last' | 'sum' | IsEntry> = {
  cacheReadTokens: 'sum',
  cacheWriteTokens: 'sum',
  calls: 'sum',
  costUsd: 'sum',
  embeddingTokens: 'sum',
  errors: 'sum',
  finishReason: 'last',
  inputTokens: 'sum',
  model: 'last',
  msToFinish: 'sum',
  msToFirstChunk: 'last',
  outputTokens: 'sum',
  provider: 'last',
  reasoningTokens: 'sum',
  tokensPerSecond: 'last',
  toolCalls: isName,
  tools: isToolRun,
  totalTokens: 'sum'
}

type Totals = Map<string, number | string | unknown[]>

const totals = new WeakMap<object, Totals>()

const foldMetrics = (total: Totals, metrics: AIMetrics): void => {
  const incoming = new Map<string, unknown>(Object.entries(metrics))
  if (typeof incoming.get('calls') !== 'number') {
    incoming.set('calls', 1)
  }
  for (const [key, rule] of Object.entries(COMBINE)) {
    const value = incoming.get(key)
    if (typeof rule === 'function') {
      const entries = Array.isArray(value) ? value.filter(rule) : []
      if (entries.length > 0) {
        const previous = total.get(key)
        total.set(key, [
          ...(Array.isArray(previous) ? previous : []),
          ...entries
        ])
      }
      continue
    }
    if (typeof value !== 'number' && typeof value !== 'string') {
      continue
    }
    const previous = total.get(key)
    total.set(
      key,
      rule === 'sum' &&
        typeof previous === 'number' &&
        typeof value === 'number'
        ? previous + value
        : value
    )
  }
}

type MergeAIMetricsArgs =
  | [log: Pick<RequestScopedLogger, 'mergeContext'>, metrics: AIMetrics]
  | [logger: Pick<Logger, 'mergeContext'>, request: Request, metrics: AIMetrics]

const foldInto = (
  scope: object,
  metrics: AIMetrics
): Record<string, number | string | unknown[]> | undefined => {
  if (Object.keys(metrics).length === 0) {
    return
  }
  const total: Totals = totals.get(scope) ?? new Map()
  foldMetrics(total, metrics)
  // Such a logger lives as long as the process, and so would its totals.
  if (!(WRITES_NOTHING in scope)) {
    totals.set(scope, total)
  }
  return Object.fromEntries(total)
}

const requestKey = (logger: object, request: Request): object => {
  if (
    REQUEST_LOGGER in logger &&
    typeof logger[REQUEST_LOGGER] === 'function'
  ) {
    const log = logger[REQUEST_LOGGER](request)
    if (typeof log === 'object' && log !== null) {
      return log
    }
  }
  return request
}

/**
 * Adds LLM usage to the request's context, under `ai`, for its next log line.
 * Several calls in one request accumulate: counts and durations are summed,
 * descriptive fields keep the last call's value.
 *
 * Takes the handler's `log`, or the plugin's `store.logger` with the request.
 */
export const mergeAIMetrics = (...args: MergeAIMetricsArgs): void => {
  if (args.length === 2) {
    const [log, metrics] = args
    const ai = foldInto(log, metrics)
    if (ai) {
      log.mergeContext({ ai })
    }
    return
  }
  const [logger, request, metrics] = args
  const ai = foldInto(requestKey(logger, request), metrics)
  if (ai) {
    logger.mergeContext(request, { ai })
  }
}

interface AIUsage {
  inputTokens: {
    cacheRead?: number | undefined
    cacheWrite?: number | undefined
    noCache?: number | undefined
    total: number | undefined
  }
  outputTokens: { reasoning: number | undefined; total: number | undefined }
}

interface AIModelRef {
  modelId: string
  provider: string
}

interface AIFinish {
  finishReason: { unified: string }
  usage: AIUsage
}

interface AIStreamChunk extends Partial<AIFinish> {
  toolName?: unknown
  type: string
}

/** Fits the AI SDK's `LanguageModelMiddleware` without importing the SDK. */
export interface AIMiddleware {
  wrapGenerate: <
    T extends AIFinish & { content?: readonly AIStreamChunk[] }
  >(options: {
    doGenerate: () => PromiseLike<T>
    model: AIModelRef
  }) => Promise<T>
  wrapStream: <T extends { stream: ReadableStream<AIStreamChunk> }>(options: {
    doStream: () => PromiseLike<T>
    model: AIModelRef
  }) => Promise<T>
}

type AILog = Pick<RequestScopedLogger, 'info' | 'mergeContext' | 'warn'>

/** A logger, or a function that returns the one for the current call. */
type AILogSource = AILog | (() => AILog)

const recordNothing = (): void => {
  // The resolver gave no logger, so the call is not recorded.
}

const NO_LOG: AILog = {
  info: recordNothing,
  mergeContext: recordNothing,
  warn: recordNothing
}
Object.defineProperty(NO_LOG, WRITES_NOTHING, {
  enumerable: false,
  value: true
})

const resolveLog = (source: AILogSource): AILog => {
  if (typeof source !== 'function') {
    return source
  }
  try {
    const log = source()
    return typeof log === 'object' && log !== null ? log : NO_LOG
  } catch {
    // A logging failure must not fail the model call it observes.
    return NO_LOG
  }
}

const MS_PER_SECOND = 1000

const positive = (tokens: unknown): number | undefined =>
  typeof tokens === 'number' && tokens > 0 ? tokens : undefined

// Reasoning mostly comes before the first text, where the rate's clock starts.
const ratedTokens = ({
  reasoning,
  total
}: AIUsage['outputTokens']): number | undefined => {
  const hidden = positive(reasoning)
  return total === undefined || hidden === undefined
    ? total
    : positive(total - hidden)
}

const isFinishChunk = (
  chunk: AIStreamChunk
): chunk is AIStreamChunk & AIFinish => chunk.type === 'finish'

// A stream announces a tool with `tool-input-start` before its `tool-call`;
// only the `tool-call` counts, so each call is named once.
const toolCallName = (part: AIStreamChunk): string | undefined =>
  part.type === 'tool-call' && typeof part.toolName === 'string'
    ? part.toolName
    : undefined

const toolCallNames = (parts: readonly AIStreamChunk[] | undefined): string[] =>
  Array.isArray(parts) ? parts.flatMap(part => toolCallName(part) ?? []) : []

const isLineSettled = (log: object): boolean =>
  LINE_SETTLED in log &&
  typeof log[LINE_SETTLED] === 'function' &&
  log[LINE_SETTLED]() === true

const recordCall = (
  log: AILog,
  prices: Record<string, AIModelPrice> | undefined,
  model: AIModelRef,
  { finishReason, usage }: AIFinish,
  toolCalls: string[],
  startedAt: number,
  msToFirstChunk?: number
): void => {
  try {
    const inputTokens = usage.inputTokens.total
    const outputTokens = usage.outputTokens.total
    const rated = ratedTokens(usage.outputTokens)
    const msToFinish = performance.now() - startedAt
    const msStreaming =
      msToFirstChunk === undefined ? 0 : msToFinish - msToFirstChunk
    const failed =
      finishReason.unified === 'error' || finishReason.unified === 'interrupted'
    mergeAIMetrics(log, {
      cacheReadTokens: positive(usage.inputTokens.cacheRead),
      cacheWriteTokens: positive(usage.inputTokens.cacheWrite),
      costUsd: callCost(prices, model.modelId, usage),
      errors: failed ? 1 : undefined,
      finishReason: finishReason.unified,
      inputTokens,
      model: model.modelId,
      msToFinish,
      msToFirstChunk,
      outputTokens,
      provider: model.provider,
      reasoningTokens: usage.outputTokens.reasoning,
      tokensPerSecond:
        rated !== undefined && msStreaming > 0
          ? rated / (msStreaming / MS_PER_SECOND)
          : undefined,
      toolCalls,
      totalTokens:
        inputTokens !== undefined && outputTokens !== undefined
          ? inputTokens + outputTokens
          : undefined
    })
    if (isLineSettled(log)) {
      if (failed) {
        log.warn('ai call failed')
      } else {
        log.info('ai call finished')
      }
    }
  } catch {
    // A logging failure must not fail the model call it observes.
  }
}

const recordFailure = (
  log: AILog,
  model: AIModelRef,
  startedAt: number,
  toolCalls: string[] = []
): void => {
  try {
    mergeAIMetrics(log, {
      calls: 1,
      errors: 1,
      finishReason: 'error',
      model: model.modelId,
      msToFinish: performance.now() - startedAt,
      provider: model.provider,
      toolCalls
    })
    if (isLineSettled(log)) {
      log.warn('ai call failed')
    }
  } catch {
    // A logging failure must not hide the model error it observes.
  }
}

const awaitRecordingFailure = async <T>(
  log: AILog,
  model: AIModelRef,
  call: () => PromiseLike<T>
): Promise<{ result: T; startedAt: number }> => {
  const startedAt = performance.now()
  try {
    return { result: await call(), startedAt }
  } catch (error) {
    recordFailure(log, model, startedAt)
    throw error
  }
}

/** Rates in US dollars per one million tokens. */
export interface AIModelPrice {
  /** Input tokens read from the prompt cache. Defaults to `input`. */
  cacheRead?: number
  /** Input tokens written to the prompt cache. Defaults to `input`. */
  cacheWrite?: number
  /** Input tokens that were not read from or written to the cache. */
  input: number
  /** Output tokens, reasoning included. */
  output: number
}

export interface AIMiddlewareOptions {
  /**
   * Rates per model id, the id the line shows as `ai.model`. A call whose
   * model is not listed adds no cost.
   */
  prices?: Record<string, AIModelPrice>
}

const PRICE_RATES = ['input', 'output', 'cacheRead', 'cacheWrite'] as const

type PriceRate = (typeof PRICE_RATES)[number]

const isPriceRate = (key: string): key is PriceRate =>
  (PRICE_RATES as readonly string[]).includes(key)

const invalidAIConfig = (detail: string): never => {
  throw new Error(`logixlysia: invalid aiMiddleware config — ${detail}`)
}

const describeType = (value: unknown): string => {
  if (value === null) {
    return 'null'
  }
  if (Array.isArray(value)) {
    return 'array'
  }
  return typeof value
}

const describeRate = (value: unknown): string =>
  typeof value === 'string' ? `'${value}'` : String(value)

const checkPrice = (modelId: string, entry: unknown): AIModelPrice => {
  const label = `prices['${modelId}']`
  if (!isRecord(entry)) {
    return invalidAIConfig(
      `${label} must be an object, got ${describeType(entry)}`
    )
  }
  for (const key of Object.keys(entry)) {
    if (!isPriceRate(key)) {
      invalidAIConfig(
        `${label} has an unknown rate '${key}'; the rates are input, output, cacheRead and cacheWrite`
      )
    }
  }
  const price: Partial<Record<PriceRate, number>> = {}
  for (const rate of PRICE_RATES) {
    const value = entry[rate]
    const required = rate === 'input' || rate === 'output'
    if (value === undefined && !required) {
      continue
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return invalidAIConfig(
        `${label}.${rate} must be a finite number at or above 0, got ${describeRate(value)}`
      )
    }
    price[rate] = value
  }
  return price as AIModelPrice
}

const checkPrices = (
  prices: unknown
): Record<string, AIModelPrice> | undefined => {
  if (prices === undefined) {
    return
  }
  if (!isRecord(prices)) {
    return invalidAIConfig(
      `prices must be an object, got ${describeType(prices)}`
    )
  }
  return Object.fromEntries(
    Object.entries(prices).map(([modelId, entry]) => [
      modelId,
      checkPrice(modelId, entry)
    ])
  )
}

const TOKENS_PER_PRICE_UNIT = 1_000_000

const tokenCount = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined

const uncachedInput = (
  usage: AIUsage,
  cacheRead: number | undefined,
  cacheWrite: number | undefined
): number | undefined => {
  const noCache = tokenCount(usage.inputTokens.noCache)
  if (noCache !== undefined) {
    return noCache
  }
  const total = tokenCount(usage.inputTokens.total)
  if (total === undefined) {
    return
  }
  return Math.max(total - (cacheRead ?? 0) - (cacheWrite ?? 0), 0)
}

const callCost = (
  prices: Record<string, AIModelPrice> | undefined,
  modelId: string,
  usage: AIUsage
): number | undefined => {
  if (!(prices && Object.hasOwn(prices, modelId))) {
    return
  }
  const price = prices[modelId]
  const cacheRead = tokenCount(usage.inputTokens.cacheRead)
  const cacheWrite = tokenCount(usage.inputTokens.cacheWrite)
  const output = tokenCount(usage.outputTokens.total)
  const uncached = uncachedInput(usage, cacheRead, cacheWrite)
  if (
    uncached === undefined &&
    cacheRead === undefined &&
    cacheWrite === undefined &&
    output === undefined
  ) {
    return
  }
  const cost =
    ((uncached ?? 0) * price.input +
      (cacheRead ?? 0) * (price.cacheRead ?? price.input) +
      (cacheWrite ?? 0) * (price.cacheWrite ?? price.input) +
      (output ?? 0) * price.output) /
    TOKENS_PER_PRICE_UNIT
  // A product that overflows would be written as null in JSON.
  return Number.isFinite(cost) ? cost : undefined
}

const middlewareFor = (
  source: AILogSource,
  prices: Record<string, AIModelPrice> | undefined
): AIMiddleware => ({
  wrapGenerate: async ({ doGenerate, model }) => {
    const log = resolveLog(source)
    const { result, startedAt } = await awaitRecordingFailure(
      log,
      model,
      doGenerate
    )
    recordCall(
      log,
      prices,
      model,
      result,
      toolCallNames(result.content),
      startedAt
    )
    return result
  },
  wrapStream: async ({ doStream, model }) => {
    const log = resolveLog(source)
    const { result, startedAt } = await awaitRecordingFailure(
      log,
      model,
      doStream
    )
    const reader = result.stream.getReader()
    let finish: AIFinish | undefined
    let msToFirstChunk: number | undefined
    const toolCalls: string[] = []
    let settled = false
    const settle = (): void => {
      if (settled) {
        return
      }
      settled = true
      if (finish) {
        recordCall(
          log,
          prices,
          model,
          finish,
          toolCalls,
          startedAt,
          msToFirstChunk
        )
      } else {
        recordFailure(log, model, startedAt, toolCalls)
      }
    }
    // Bun 1.3 never calls a TransformStream's cancel, so a transformer cannot
    // see the source fail; reading the source directly can.
    const stream = new ReadableStream<AIStreamChunk>({
      cancel: reason => {
        // The cancel ends a pending read as done: the client left, the call
        // did not fail. Once the finish chunk was read, the call completed
        // and its usage is known, so it is still recorded.
        if (finish) {
          settle()
        }
        settled = true
        return reader.cancel(reason)
      },
      pull: async controller => {
        let next: Awaited<ReturnType<typeof reader.read>>
        try {
          next = await reader.read()
        } catch (error) {
          settle()
          controller.error(error)
          return
        }
        if (next.done) {
          settle()
          controller.close()
          return
        }
        const chunk = next.value
        if (msToFirstChunk === undefined && chunk.type === 'text-delta') {
          msToFirstChunk = performance.now() - startedAt
        }
        if (isFinishChunk(chunk)) {
          finish = chunk
        }
        const toolName = toolCallName(chunk)
        if (toolName !== undefined) {
          toolCalls.push(toolName)
        }
        controller.enqueue(chunk)
      }
    })
    return { ...result, stream }
  }
})

/**
 * Records every call of a wrapped AI SDK model on the request's log, streams
 * included: `wrapLanguageModel({ model, middleware: aiMiddleware(log) })`.
 * Pass `{ prices }` to add each call's cost as `costUsd`.
 *
 * Pass a function that returns the logger, such as `useLogger`, to build the
 * model once: it runs at the start of each model call. With `useLogger`, set
 * `useAsyncLocalStorage: true`.
 *
 * Usage lands on the request's line. A call that finishes after that line was
 * written writes its own line.
 */
export const aiMiddleware = (
  log: AILogSource,
  options?: AIMiddlewareOptions
): AIMiddleware => middlewareFor(log, checkPrices(options?.prices))

interface AIToolExecutionEnd {
  toolCall: { toolName: string }
  toolExecutionMs: number
  toolOutput: { error?: unknown; type: string }
}

interface AIEmbedEnd {
  usage: { tokens: number }
}

/** Fits an entry of the AI SDK's `telemetry.integrations` without importing the SDK. */
export interface AITelemetry {
  onEmbedEnd: (event: AIEmbedEnd) => void
  onToolExecutionEnd: (event: AIToolExecutionEnd) => void
}

const toolError = (error: unknown): AIToolRun['error'] => {
  // The SDK clears the error when its `recordOutputs` option is false.
  if (error === undefined) {
    return
  }
  try {
    return error instanceof Error
      ? { message: error.message, name: error.name }
      : { message: String(error), name: 'Error' }
  } catch {
    // A thrown value with no text form, such as `Object.create(null)`.
  }
}

/**
 * Records each tool execution's duration and outcome under `ai.tools`, and
 * each embedding call's tokens under `ai.embeddingTokens`:
 * `generateText({ ..., telemetry: { integrations: [aiTelemetry(log)] } })`.
 * Takes the same logger, or function that returns one, as `aiMiddleware`.
 * Needs AI SDK 7: it implements that major's `onToolExecutionEnd` and
 * `onEmbedEnd` hooks, and older majors name them differently.
 *
 * An embedding call that finishes after the request's line was written writes
 * its own line. A tool that does is carried by the next model call's line.
 */
export const aiTelemetry = (log: AILogSource): AITelemetry => ({
  onEmbedEnd: ({ usage }) => {
    const tokens = tokenCount(usage?.tokens)
    if (tokens === undefined) {
      return
    }
    const target = resolveLog(log)
    try {
      mergeAIMetrics(target, { calls: 0, embeddingTokens: tokens })
      if (isLineSettled(target)) {
        target.info('ai call finished')
      }
    } catch {
      // A logging failure must not fail the embedding call it observes.
    }
  },
  onToolExecutionEnd: ({ toolCall, toolExecutionMs, toolOutput }) => {
    const target = resolveLog(log)
    try {
      const ok = toolOutput.type !== 'tool-error'
      const error = ok ? undefined : toolError(toolOutput.error)
      // A late tool writes no line: the model call after it carries it.
      mergeAIMetrics(target, {
        calls: 0,
        tools: [
          {
            durationMs: toolExecutionMs,
            name: toolCall.toolName,
            ok,
            ...(error ? { error } : {})
          }
        ]
      })
    } catch {
      // A logging failure must not fail the tool it observes.
    }
  }
})
