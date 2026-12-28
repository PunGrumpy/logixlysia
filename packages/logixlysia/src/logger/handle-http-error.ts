import type { RequestContextStore } from '../context/request-context'
import {
  asStatusResponse,
  errorStatus,
  levelForStatus
} from '../helpers/status'
import type { Options, RequestInfo, StoreData } from '../interfaces'
import type { SamplingRuntime } from '../sampling'
import { normalizeLoggedError } from '../utils/error'
import { reportFormatError } from '../utils/report'
import type { FormatContexts } from './create-logger'
import { emit, isSuppressed } from './emit'
import type { Sinks } from './emit'

export const handleHttpError = (
  request: RequestInfo,
  error: unknown,
  store: StoreData,
  options: Options,
  contextStore: RequestContextStore,
  sinks: Sinks,
  formatContexts: FormatContexts,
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
      formatContexts,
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
