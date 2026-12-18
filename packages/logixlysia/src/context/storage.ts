import { AsyncLocalStorage } from 'node:async_hooks'
import type { LogFields, RequestScopedLogger } from '../interfaces'
import { createErrorReporter } from '../utils/report'
import { WRITES_NOTHING } from './writes-nothing'

export const loggerStorage: AsyncLocalStorage<RequestScopedLogger> =
  new AsyncLocalStorage<RequestScopedLogger>()

const writeNothing = (): void => {
  // Outside a request there is no log to write into.
}

export const assertForkArguments = (label: unknown, fn: unknown): void => {
  if (typeof label !== 'string' || label.length === 0) {
    throw new TypeError(
      "logixlysia: log.fork(label, fn) expects a non-empty label first, e.g. log.fork('send-email', async log => {})"
    )
  }
  if (typeof fn !== 'function') {
    throw new TypeError(
      "logixlysia: log.fork(label, fn) expects a function second, e.g. log.fork('send-email', async log => {})"
    )
  }
}

const reportOutsideRequestFailure = createErrorReporter(
  'format',
  'log.fork() outside a request failed'
)

const runOutsideRequest = async (
  label: string,
  fn: (log: RequestScopedLogger) => unknown
): Promise<void> => {
  try {
    await fn(noopRequestLogger)
  } catch (error) {
    // No plugin is in scope, so neither its onError nor its redaction can
    // apply: name the kind of failure, never its message or stack.
    const kind = error instanceof Error ? error.name : typeof error
    reportOutsideRequestFailure(
      `'${label}' threw ${kind}. Run it inside a request with useAsyncLocalStorage: true, or with plugin.runJob(), to log the error.`
    )
  }
}

export const noopRequestLogger: RequestScopedLogger = {
  debug: writeNothing,
  discard: writeNothing,
  error: writeNothing,
  fork: (label, fn) => {
    assertForkArguments(label, fn)
    return runOutsideRequest(label, fn)
  },
  info: writeNothing,
  mergeContext: writeNothing,
  warn: writeNothing
}
Object.defineProperty(noopRequestLogger, WRITES_NOTHING, {
  enumerable: false,
  value: true
})

let storageEnabled = false
let storageDisabled = false
let warnedAboutFallback = false

export const recordStorageMode = (enabled: boolean): void => {
  if (enabled) {
    storageEnabled = true
  } else {
    storageDisabled = true
  }
}

const warnOnceAboutFallback = (): void => {
  const lostContextForSure = storageDisabled && !storageEnabled
  if (
    warnedAboutFallback ||
    !lostContextForSure ||
    process.env.NODE_ENV === 'production'
  ) {
    return
  }
  warnedAboutFallback = true
  console.warn(
    '[logixlysia] useLogger() returned a logger that writes nothing, so request context is lost. Set `useAsyncLocalStorage: true` in the plugin config to get the request logger.'
  )
}

/**
 * The current request's logger, or a no-op one outside a request.
 *
 * Pass the same field type you gave the plugin to keep context typed away
 * from the Elysia handler: `useLogger<CheckoutFields>()`.
 */
export const useLogger = <
  TFields extends object = LogFields
>(): RequestScopedLogger<TFields> => {
  const store = loggerStorage.getStore()
  if (!store) {
    warnOnceAboutFallback()
  }
  return (store ?? noopRequestLogger) as RequestScopedLogger<TFields>
}
