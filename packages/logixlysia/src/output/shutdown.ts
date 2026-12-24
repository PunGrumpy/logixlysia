// Not the global one, which a test's fake timers replace. They would hold every
// flush.
import { setImmediate as nextTurn } from 'node:timers'
import type { Options } from '../interfaces'
import { runHook } from '../utils/hook'
import { printFailure } from '../utils/report'
import { settlesBefore } from '../utils/settles-before'
import { closeAllFileSinks, flushAllFileSinks } from './file-sink'
import { closeTransports, flushTransports } from './index'

/**
 * An `AbortSignal` that aborts `ms` from now, or at once for `0`. Its timer
 * holds the process until it fires or `dispose` clears it, so a caller
 * waiting on the signal is always answered.
 */
export const startDeadline = (
  ms: number
): { dispose: () => void; signal: AbortSignal } => {
  const controller = new AbortController()
  const timer = ms > 0 ? setTimeout(() => controller.abort(), ms) : undefined
  if (timer === undefined) {
    controller.abort()
  }
  return { dispose: () => clearTimeout(timer), signal: controller.signal }
}

/** Resolves once Elysia has run the `afterResponse` hooks of this turn. */
export const afterResponseHooks = (): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  nextTurn(() => {
    nextTurn(resolve)
  })
  return promise
}

/**
 * The options of plugins whose hooks write the lines. The last of those hooks
 * runs after the answer, too late to hold a flush that began with it.
 */
export const flushedAfterHooks = new WeakSet<Options>()

/** Lines that are due but wait a moment for Elysia's last hooks. */
const dueLines = new Set<Promise<void>>()

/** Makes a flush wait for `due`, which must settle soon and never reject. */
export const holdFlushes = async (due: Promise<void>): Promise<void> => {
  dueLines.add(due)
  await due
  dueLines.delete(due)
}

export const flushAll = async (
  options: Options,
  signal?: AbortSignal
): Promise<void> => {
  const isAfterHooks = flushedAfterHooks.has(options)
  if (isAfterHooks || dueLines.size > 0) {
    const due = [isAfterHooks ? afterResponseHooks() : undefined, ...dueLines]
    await settlesBefore(Promise.all(due), signal)
  }
  await Promise.allSettled([
    settlesBefore(flushAllFileSinks(), signal),
    flushTransports(options, signal)
  ])
}

/**
 * Flushes every transport and file sink and, with `close`, releases them,
 * waiting at most `timeoutMs` for both. Transports get the deadline as
 * `{ signal }`; a file write is only waited for, never aborted. Reports
 * once if the deadline passed; `0` starts the work and neither waits nor
 * reports.
 */
export const shutdownWithin = async (
  options: Options,
  timeoutMs: number,
  { close }: { close: boolean }
): Promise<void> => {
  const deadline = startDeadline(timeoutMs)
  await flushAll(options, deadline.signal)
  if (close) {
    await Promise.allSettled([
      closeTransports(options, deadline.signal),
      settlesBefore(closeAllFileSinks(), deadline.signal)
    ])
  }
  deadline.dispose()
  if (deadline.signal.aborted && timeoutMs > 0) {
    const onError = options.config?.onError
    const error = new Error(
      `[logixlysia] shutdown flush did not complete within ${timeoutMs}ms; some transport or file writes may not have been flushed.`
    )
    if (onError) {
      runHook(() => onError({ error, sink: 'shutdown' }))
    } else {
      printFailure(error.message)
    }
  }
}
