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
import {
  callWithLosses,
  createErrorReporter,
  logWithLosses,
  lossesOfLine,
  reportLosses
} from '../utils/report'
import type { CallLosses } from '../utils/report'
import { settlesBefore } from '../utils/settles-before'
import { shareText, stopSharing } from '../utils/shared-text'
import { jobPath, jobUrl } from '../utils/synthetic-request'

const reportTransportError = createErrorReporter(
  'transport',
  'transport failed'
)

/** Reports a failed call of `transport`, by the lines that it lost. */
const reportLostLines = (
  error: unknown,
  onError: ((context: SinkErrorContext) => void) | undefined,
  transport: Transport,
  losses: CallLosses | undefined
): void =>
  reportLosses(
    error,
    losses,
    hooks => onError !== undefined && hooks.includes(onError),
    (failure, hooks) =>
      reportTransportError(failure, hooks && onError, transport, hooks)
  )

const MAX_TRACKED_PENDING = 1024
/** Every tracked promise, oldest first, with the transports that returned it. */
const pendingWork = new Map<Promise<unknown>, Transport[]>()

/**
 * Remembers an in-flight `log()` promise and its transport so a flush can
 * wait for it, and reports its rejection. Tracking is bounded: under
 * sustained load the oldest entry is dropped rather than letting a slow
 * transport grow it without limit.
 */
const watch = async (
  transport: Transport,
  pending: Promise<void>,
  onError: ((context: SinkErrorContext) => void) | undefined,
  losses: CallLosses | undefined
): Promise<void> => {
  if (pendingWork.size >= MAX_TRACKED_PENDING) {
    const [oldest] = pendingWork.keys()
    pendingWork.delete(oldest)
  }
  const owners = pendingWork.get(pending) ?? []
  if (!owners.includes(transport)) {
    pendingWork.set(pending, [...owners, transport])
  }
  try {
    await pending
  } catch (error) {
    reportLostLines(error, onError, transport, losses)
  } finally {
    pendingWork.delete(pending)
  }
}

export interface LogToTransportsInput {
  data: Record<string, unknown>
  level: LogLevel
  options: Options
  precomputed: PrecomputedLogParts
  request: LoggedRequest
  store: StoreData
}

const textBefore = (mark: string, text: string): string => {
  const end = text.indexOf(mark)
  return end === -1 ? text : text.slice(0, end)
}

const recordUrl = (
  request: LoggedRequest,
  logQueryParams: boolean | undefined
): string => {
  const path = jobPath(request)
  if (path !== undefined) {
    return jobUrl(path)
  }
  const { url } = request
  return logQueryParams ? url : textBefore('?', textBefore('#', url))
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
  const recordRequest: { method: string; route?: string; url: string } = {
    method: request.method,
    url: recordUrl(request, options.config?.logQueryParams)
  }
  if (precomputed.route !== undefined) {
    recordRequest.route = precomputed.route
  }
  const service = configuredService(options)
  const { durationMs } = precomputed
  const meta: Record<string, unknown> = service
    ? { request: recordRequest, service, ...data, durationMs }
    : { request: recordRequest, ...data, durationMs }
  // Both win over a key of the same name in the data.
  meta.request = recordRequest
  if (service) {
    meta.service = service
  }
  return meta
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
    const losses = lossesOfLine()
    try {
      const { minLevel } = transport
      if (minLevel !== undefined && levelRank(level) < levelRank(minLevel)) {
        continue
      }
      if (shares) {
        shareText(transport, meta)
      }
      // Each transport gets its own Date: one that mutates it must not move
      // the time the other sinks write.
      const details = { time: new Date(loggedAt) }
      const result = losses
        ? logWithLosses(losses, transport, level, message, meta, details)
        : transport.log(level, message, meta, details)
      // A JavaScript transport may return anything, such as what `push()` does.
      // Only an object or a function can be a promise.
      if (
        (typeof result === 'object' && result !== null) ||
        typeof result === 'function'
      ) {
        watch(transport, result, onError, losses)
      }
    } catch (error) {
      reportLostLines(error, onError, transport, losses)
    }
  }
  if (shares) {
    stopSharing()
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
  const losses: CallLosses = { lines: new Set() }
  const call = (async () => {
    try {
      await callWithLosses(losses, () =>
        signal ? transport[method]?.({ signal }) : transport[method]?.()
      )
    } catch (error) {
      reportLostLines(error, onError, transport, losses)
    }
  })()
  // Stops waiting at the deadline whether or not the transport reads the
  // signal. A failure after that is still reported.
  await settlesBefore(call, signal)
}

export const flushTransports = async (
  options: Options,
  signal?: AbortSignal
): Promise<void> => {
  const onError = options.config?.onError
  await Promise.allSettled(
    (options.config?.transports ?? []).map(async transport => {
      const ownPending = [...pendingWork]
        .filter(([, owners]) => owners.includes(transport))
        .map(([pending]) => pending)
      await runLifecycleCall(transport, 'flush', signal, onError)
      if (ownPending.length === 0) {
        return
      }
      // A log() still running when flush() started may buffer its entry after
      // flush() looked, so flush once more when it settles.
      await settlesBefore(Promise.allSettled(ownPending), signal)
      if (!signal?.aborted) {
        await runLifecycleCall(transport, 'flush', signal, onError)
      }
    })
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
