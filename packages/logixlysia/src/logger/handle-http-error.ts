import type { RequestContextStore } from '../context/request-context'
import { asStatusResponse, levelForStatus } from '../helpers/status'
import type { Options, RequestInfo, StoreData } from '../interfaces'
import type { SamplingRuntime } from '../sampling'
import { normalizeLoggedError } from '../utils/error'
import { reportFormatError } from '../utils/report'
import type { FormatContext } from './create-logger'
import { emit, isSuppressed } from './emit'
import type { Sinks } from './emit'

const ownStatus = (value: unknown): number | undefined => {
  try {
    const status =
      typeof value === 'object' && value !== null && 'status' in value
        ? value.status
        : undefined
    return typeof status === 'number' ? status : undefined
  } catch {
    // A thrown value that cannot be read has no status of its own.
  }
}

export const errorStatus = (error: unknown): number => {
  const statusResponse = asStatusResponse(error)
  if (statusResponse) {
    return statusResponse.code
  }
  return ownStatus(error) ?? 500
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

    const data: Record<string, unknown> = { error: safeError, message, status }

    emit({
      contextStore,
      data,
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
