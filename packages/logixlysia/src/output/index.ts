import { levelRank } from '../helpers/level'
import type {
  LogLevel,
  Options,
  SinkErrorContext,
  StoreData,
  Transport
} from '../interfaces'
import type { PrecomputedLogParts } from '../logger/create-logger'
import type { LoggedRequest } from '../utils/redact'
import { createErrorReporter } from '../utils/report'
import { shareCopy, stopSharing } from '../utils/shared-snapshot'
import { jobPath, jobUrl } from '../utils/synthetic-request'

const reportTransportError = createErrorReporter(
  'transport',
  'transport failed'
)

const MAX_TRACKED_PENDING = 1024
const pendingTransportWork = new Set<Promise<unknown>>()
const pendingByTransport = new WeakMap<Transport, Set<Promise<unknown>>>()
/** The per-transport set each tracked promise sits in, so eviction clears it too. */
const ownerSetOf = new WeakMap<Promise<unknown>, Set<Promise<unknown>>>()

const untrack = (pending: Promise<unknown>): void => {
  pendingTransportWork.delete(pending)
  ownerSetOf.get(pending)?.delete(pending)
}

/**
 * Remembers an in-flight `log()` promise and its transport so a flush can
 * wait for it, and reports its rejection. Tracking is bounded: under
 * sustained load the oldest entry is dropped rather than letting a slow
 * transport grow it without limit.
 */
const watch = async (
  transport: Transport,
  pending: Promise<void>,
  onError: ((context: SinkErrorContext) => void) | undefined
): Promise<void> => {
  if (pendingTransportWork.size >= MAX_TRACKED_PENDING) {
    const oldest = pendingTransportWork.values().next().value
    if (oldest) {
      untrack(oldest)
    }
  }
  let own = pendingByTransport.get(transport)
  if (!own) {
    own = new Set()
    pendingByTransport.set(transport, own)
  }
  pendingTransportWork.add(pending)
  own.add(pending)
  ownerSetOf.set(pending, own)
  try {
    await pending
  } catch (error) {
    reportTransportError(error, onError)
  } finally {
    untrack(pending)
  }
}

const isBelowMinLevel = (
  level: LogLevel,
  minLevel: LogLevel | undefined
): boolean => minLevel !== undefined && levelRank(level) < levelRank(minLevel)

interface LogToTransportsInput {
  data: Record<string, unknown>
  level: LogLevel
  options: Options
  precomputed: PrecomputedLogParts
  request: LoggedRequest
  store: StoreData
}

const withoutQuery = (url: string): string => {
  const query = url.indexOf('?')
  const fragment = url.indexOf('#')
  if (query === -1 && fragment === -1) {
    return url
  }
  if (query === -1) {
    return url.slice(0, fragment)
  }
  if (fragment === -1) {
    return url.slice(0, query)
  }
  return url.slice(0, Math.min(query, fragment))
}

const recordUrl = (
  request: LoggedRequest,
  logQueryParams: boolean | undefined
): string => {
  const path = jobPath(request)
  if (path !== undefined) {
    return jobUrl(path)
  }
  return logQueryParams ? request.url : withoutQuery(request.url)
}

/** `config.service` when it names something, else `undefined`. */
export const configuredService = (options: Options): string | undefined =>
  options.config?.service?.trim() || undefined

/** The record transports receive as `meta`, and the body of the JSON console line. */
export const toRecordMeta = ({
  data,
  options,
  precomputed,
  request
}: Omit<LogToTransportsInput, 'level' | 'store'>): Record<string, unknown> => {
  // The record's request wins over a `request` key in the data.
  const { request: _dataRequest, ...ownData } = data
  const recordRequest: { method: string; route?: string; url: string } = {
    method: request.method,
    url: recordUrl(request, options.config?.logQueryParams)
  }
  if (precomputed.route !== undefined) {
    recordRequest.route = precomputed.route
  }
  const service = configuredService(options)
  if (service === undefined) {
    return {
      request: recordRequest,
      ...ownData,
      durationMs: precomputed.durationMs
    }
  }
  // The configured service wins over a `service` key in the data.
  const { service: _dataService, ...dataWithoutService } = ownData
  return {
    request: recordRequest,
    service,
    ...dataWithoutService,
    durationMs: precomputed.durationMs
  }
}

export const logToTransports = (input: LogToTransportsInput): void => {
  const { level, data, options } = input
  const transports = options.config?.transports ?? []
  if (transports.length === 0) {
    return
  }
  const onError = options.config?.onError

  const message = typeof data.message === 'string' ? data.message : ''
  const meta = toRecordMeta(input)
  const loggedAt = input.precomputed.time?.getTime() ?? Date.now()

  const shares = transports.length > 1
  for (const transport of transports) {
    try {
      if (isBelowMinLevel(level, transport.minLevel)) {
        continue
      }
      if (shares) {
        shareCopy(transport, meta)
      }
      // Each transport gets its own Date: one that mutates it must not move
      // the time the other sinks write.
      const result = transport.log(level, message, meta, {
        time: new Date(loggedAt)
      })
      // A JavaScript transport may return anything, such as what `push()` does.
      // Only an object or a function can be a promise.
      if (
        (typeof result === 'object' && result !== null) ||
        typeof result === 'function'
      ) {
        watch(transport, result, onError)
      }
    } catch (error) {
      reportTransportError(error, onError)
    }
  }
  if (shares) {
    stopSharing()
  }
}

/** Resolves when `work` settles or `signal` aborts, whichever comes first. */
export const untilSettledOrAborted = async (
  work: Promise<unknown>,
  signal: AbortSignal
): Promise<void> => {
  if (signal.aborted) {
    return
  }
  const { promise: aborted, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  const stop = (): void => resolve()
  signal.addEventListener('abort', stop, { once: true })
  try {
    await Promise.race([work, aborted])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

const callTransport = async (
  transport: Transport,
  method: 'close' | 'flush',
  signal: AbortSignal | undefined,
  onError: ((context: SinkErrorContext) => void) | undefined
): Promise<void> => {
  try {
    await (signal ? transport[method]?.({ signal }) : transport[method]?.())
  } catch (error) {
    reportTransportError(error, onError)
  }
}

const runLifecycleCall = async (
  transport: Transport,
  method: 'close' | 'flush',
  signal: AbortSignal | undefined,
  onError: ((context: SinkErrorContext) => void) | undefined
): Promise<void> => {
  // Yield first so the method is called from a microtask, never inline.
  await Promise.resolve()
  const call = callTransport(transport, method, signal, onError)
  // Stops waiting at the deadline whether or not the transport reads the
  // signal. A failure after that is still reported.
  await (signal ? untilSettledOrAborted(call, signal) : call)
}

const flushTransport = async (
  transport: Transport,
  signal: AbortSignal | undefined,
  onError: ((context: SinkErrorContext) => void) | undefined
): Promise<void> => {
  const ownPending = [...(pendingByTransport.get(transport) ?? [])]
  await runLifecycleCall(transport, 'flush', signal, onError)
  if (ownPending.length === 0) {
    return
  }
  // A log() still running when flush() started may buffer its entry after
  // flush() looked, so flush once more when it settles.
  const settled = Promise.allSettled(ownPending)
  await (signal ? untilSettledOrAborted(settled, signal) : settled)
  if (signal?.aborted) {
    return
  }
  await runLifecycleCall(transport, 'flush', signal, onError)
}

export const flushTransports = async (
  options: Options,
  signal?: AbortSignal
): Promise<void> => {
  const onError = options.config?.onError
  await Promise.allSettled(
    (options.config?.transports ?? []).map(transport =>
      flushTransport(transport, signal, onError)
    )
  )
}

export const closeTransports = async (
  options: Options,
  signal?: AbortSignal
): Promise<void> => {
  const onError = options.config?.onError
  await Promise.allSettled(
    (options.config?.transports ?? []).map(transport =>
      runLifecycleCall(transport, 'close', signal, onError)
    )
  )
}
