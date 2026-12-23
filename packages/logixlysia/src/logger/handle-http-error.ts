import type { RequestContextStore } from '../context/request-context'
import { asStatusResponse, levelForStatus } from '../helpers/status'
import type { Options, RequestInfo, StoreData } from '../interfaces'
import type { SamplingRuntime } from '../sampling'
import { normalizeLoggedError } from '../utils/error'
import { reportFormatError } from '../utils/report'
import type { FormatContext } from './create-logger'
import { emit, isSuppressed } from './emit'
import type { Sinks } from './emit'

const errorStatus = (error: unknown): number => {
  const response = asStatusResponse(error)
  if (response) {
    return response.code
  }
  try {
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? error.status
        : undefined
    return typeof status === 'number' ? status : 500
  } catch {
    // A thrown value that cannot be read has no status of its own.
    return 500
  }
}

export const handleHttpError = (
  request: RequestInfo,
  error: unknown,
  store: StoreData,
  options: Options,
  contextStore: RequestContextStore,
  sinks: Sinks,
  formatContext: FormatContext,
  sampling?: SamplingRuntime
): void => {
  const { config } = options

  const status = store.status ?? errorStatus(error)
  const thrownCode = asStatusResponse(error)?.code
  // What the client got as a 2xx or 3xx keeps the level of what was thrown.
  const level = levelForStatus(status >= 400 ? status : (thrownCode ?? 500))

  if (isSuppressed(sinks, level, config?.logFilter, request)) {
    return
  }

  try {
    const { error: safeError, message } = normalizeLoggedError(
      error,
      config?.logErrorPayload === true,
      config?.autoRedact === true
    )
    emit({
      contextStore,
      data: { error: safeError, message, status },
      formatContext,
      level,
      options,
      request,
      sampling,
      sinks,
      store
    })
  } catch (failure) {
    reportFormatError(failure, config?.onError)
  }
}
