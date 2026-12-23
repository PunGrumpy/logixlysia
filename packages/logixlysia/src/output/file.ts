import { getStatusCode } from '../helpers/status'
import type { Options, SinkErrorContext } from '../interfaces'
import { createErrorReporter, reportFormatError } from '../utils/report'
import { sanitizeLogText } from '../utils/sanitize'
import { closeAllFileSinks, getFileSink } from './file-sink'
import type { LogToTransportsInput } from './index'
import { formatJsonLine } from './json-line'

const reportFileError = createErrorReporter(
  'file',
  'failed to write to log file'
)
const reportRotationError = createErrorReporter(
  'rotation',
  'log rotation failed'
)

interface LogToFileInput extends LogToTransportsInput {
  filePath: string
}

const statusText = (status: unknown): string =>
  status === undefined || status === null ? '-' : String(getStatusCode(status))

const contextText = (context: unknown): string =>
  typeof context === 'object' &&
  context !== null &&
  !Array.isArray(context) &&
  Object.keys(context).length > 0
    ? ` ${sanitizeLogText(context, Number.POSITIVE_INFINITY)}`
    : ''

const formatLine = ({
  data,
  level,
  options: { config },
  options,
  precomputed,
  request
}: LogToFileInput): string => {
  if (config?.fileFormat === 'json') {
    return `${formatJsonLine(level, data, request, precomputed, options)}\n`
  }
  const message = typeof data.message === 'string' ? data.message : ''
  const { durationMs, pathname, search, time = new Date() } = precomputed
  const target = config?.logQueryParams ? `${pathname}${search}` : pathname
  const head = `${time.toISOString()} ${level} ${request.method} ${sanitizeLogText(target, 1024)} ${statusText(data.status)} ${durationMs.toFixed(2)}ms`
  return `${head}${message ? ` ${sanitizeLogText(message)}` : ''}${contextText(data.context)}\n`
}

const reportFailedWrite = async (
  written: Promise<void>,
  onError: ((context: SinkErrorContext) => void) | undefined
): Promise<void> => {
  try {
    await written
  } catch (error) {
    reportFileError(error, onError)
    throw error
  }
}

/**
 * Not an async function: one holds what it was called with until it ends, and
 * a slow disk would then keep every record that waits for it.
 */
export const logToFile = (input: LogToFileInput): Promise<void> => {
  const { config } = input.options
  if (config?.useTransportsOnly || config?.disableFileLogging) {
    return Promise.resolve()
  }
  const onError = config?.onError
  let line: string
  try {
    line = formatLine(input)
  } catch (error) {
    reportFormatError(error, onError)
    return Promise.reject(error)
  }
  return reportFailedWrite(
    getFileSink(input.filePath).write(line, {
      logDirMode: config?.logDirMode,
      logFileMode: config?.logFileMode,
      logRotation: config?.logRotation,
      onRotationError: error => reportRotationError(error, onError)
    }),
    onError
  )
}

/** A network disk may report a lost write only when its file is closed. */
export const closeLogFiles = (options: Options): Promise<void> =>
  closeAllFileSinks(reason => reportFileError(reason, options.config?.onError))
