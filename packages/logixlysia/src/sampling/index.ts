import type {
  LogLevel,
  SamplingConfig,
  SinkErrorContext,
  TailSamplingConfig
} from '../interfaces'
import type { RequestOutcome } from '../types/config'
import { catchRejection, isThenable } from '../utils/hook'
import { createErrorReporter } from '../utils/report'
import type { HooksBehind } from '../utils/report'
import { compileGlob, isMatchablePath, matchesAnyGlob } from './glob'
import type { PathGlob } from './glob'

const FULL_RATE = 100
const DEFAULT_MAX_BUFFERED_PER_REQUEST = 100

const NO_RECORDS: readonly BufferedRecord[] = Object.freeze([])

/**
 * What head sampling decided for a single record:
 *
 * - `keep` — emit now
 * - `buffer` — hold it until the request's tail verdict is known
 * - `drop` — discard it; no tail rule can bring it back
 */
export type SamplingDecision = 'buffer' | 'drop' | 'keep'

/** A head-dropped record held until its request's tail verdict is known. */
export interface BufferedRecord {
  /** The data merged with the request's context and copied when it was logged. */
  data: Record<string, unknown>
  /** Elapsed time at capture, so a replayed record keeps its original duration. */
  durationMs: number
  /** The failure hooks behind the line, so that none hears of it as another's. */
  hooksBehind?: HooksBehind
  level: LogLevel
  /** Epoch milliseconds at capture, so a replayed record keeps the time it was logged. */
  loggedAt: number
}

export type { RequestOutcome } from '../types/config'

export interface SamplingRuntime {
  /**
   * Marks a request as one that will reach {@link SamplingRuntime.finalize} and
   * fixes its head-sampling roll, so every record it emits is kept or dropped
   * together.
   */
  begin: (key: object) => void
  /** Holds a head-dropped record, up to `maxBufferedPerRequest`. */
  buffer: (key: object, record: BufferedRecord) => void
  bufferBeforeBegin: (key: object) => void
  decide: (level: LogLevel, key: object) => SamplingDecision
  /**
   * Resolves the tail verdict for a finished request. Returns the records to
   * replay — empty when the outcome matched no tail rule — and marks a rescued
   * request so the caller's own final log bypasses head sampling too.
   */
  finalize: (key: object, outcome: RequestOutcome) => readonly BufferedRecord[]
}

type ResolvedTail = Omit<TailSamplingConfig, 'paths'> & { paths?: PathGlob[] }

const resolveTail = (
  tail: TailSamplingConfig | undefined
): ResolvedTail | undefined => {
  if (!tail) {
    return
  }

  const paths = tail.paths?.length ? tail.paths.map(compileGlob) : undefined
  if (
    tail.durationMs === undefined &&
    tail.keep === undefined &&
    tail.status === undefined &&
    paths === undefined
  ) {
    return
  }

  return {
    durationMs: tail.durationMs,
    keep: tail.keep?.bind(tail),
    paths,
    status: tail.status
  }
}

const reportKeepError = createErrorReporter(
  'sampling',
  'tail keep predicate failed'
)

const ASYNC_KEEP_MESSAGE =
  'sampling.tail.keep must be synchronous; this one returned a promise, so the request was not kept by it'

// A thrown error the client got below 400 for (a stream that failed after its
// first chunk, an error answered with a redirect) is still logged at ERROR, so
// the status rule weighs it as the 500 it is logged as.
const statusForVerdict = (outcome: RequestOutcome): number =>
  outcome.error !== undefined && outcome.status < 400 ? 500 : outcome.status

const matchesTail = (
  { durationMs, keep, paths, status }: ResolvedTail,
  outcome: RequestOutcome,
  onError: ((context: SinkErrorContext) => void) | undefined
): boolean => {
  if (
    (status !== undefined && statusForVerdict(outcome) >= status) ||
    (durationMs !== undefined && outcome.durationMs >= durationMs) ||
    (paths &&
      isMatchablePath(outcome.pathname) &&
      matchesAnyGlob(paths, outcome.pathname))
  ) {
    return true
  }
  if (keep === undefined) {
    return false
  }
  try {
    const kept: unknown = keep(outcome)
    if (isThenable(kept)) {
      catchRejection(kept)
      throw new TypeError(ASYNC_KEEP_MESSAGE)
    }
    return kept === true
  } catch (error) {
    reportKeepError(error, onError)
    return false
  }
}

export const resolveRates = (
  head: SamplingConfig['head']
): Partial<Record<LogLevel, number>> | undefined => {
  const rates = Object.entries(head ?? {}).filter(
    ([, rate]) => typeof rate === 'number' && rate < FULL_RATE
  )
  return rates.length > 0 ? Object.fromEntries(rates) : undefined
}

/**
 * Builds the sampling runtime, or `undefined` when the config drops nothing —
 * tail rules alone are a no-op, since only head-dropped records are ever
 * buffered.
 *
 * @param random Injectable for deterministic tests; defaults to `Math.random`.
 */
export const resolveSampling = (
  config?: SamplingConfig,
  random: () => number = Math.random,
  onError?: (context: SinkErrorContext) => void
): SamplingRuntime | undefined => {
  const rates = resolveRates(config?.head)
  if (!rates) {
    return
  }

  const tail = resolveTail(config?.tail)
  const maxBuffered =
    config?.maxBufferedPerRequest ?? DEFAULT_MAX_BUFFERED_PER_REQUEST

  const buffers = new WeakMap<object, BufferedRecord[]>()
  // Only requests the plugin opened (and will close) may buffer: WebSocket
  // pseudo-requests and hand-rolled `createLogger` callers never finalize, so
  // buffering for them would grow without bound.
  const inFlight = new WeakSet<object>()
  const rescued = new WeakSet<object>()
  // One roll per opened request. Keys that never call `begin` (a shared
  // WebSocket request) have no roll and are rolled per record instead, since a
  // sticky roll would fix the fate of that key for the life of the process.
  const rolls = new WeakMap<object, number>()
  const lastRolls = new WeakMap<object, number>()
  const rollOnce = (key: object): number => {
    const roll = random() * FULL_RATE
    lastRolls.set(key, roll)
    return roll
  }

  return {
    begin(key) {
      rolls.set(key, lastRolls.get(key) ?? random() * FULL_RATE)
      lastRolls.delete(key)
      if (tail) {
        inFlight.add(key)
      }
    },

    buffer(key, record) {
      const bucket = buffers.get(key) ?? []
      buffers.set(key, bucket)
      if (bucket.length >= maxBuffered) {
        return
      }
      bucket.push(record)
    },

    bufferBeforeBegin(key) {
      if (tail) {
        inFlight.add(key)
      }
    },

    decide(level, key) {
      if (rescued.has(key)) {
        return 'keep'
      }

      const rate = rates[level] ?? FULL_RATE
      const roll = rolls.get(key) ?? rollOnce(key)
      if (rate >= FULL_RATE || roll < rate) {
        return 'keep'
      }

      // A full bucket answers 'drop' so the caller never copies a record that
      // `buffer` would throw away.
      const buffered = buffers.get(key)?.length ?? 0
      return inFlight.has(key) && buffered < maxBuffered ? 'buffer' : 'drop'
    },

    finalize(key, outcome) {
      inFlight.delete(key)
      const bucket = buffers.get(key)
      buffers.delete(key)

      if (!(tail && matchesTail(tail, outcome, onError))) {
        return NO_RECORDS
      }

      rescued.add(key)
      return bucket ?? NO_RECORDS
    }
  }
}
