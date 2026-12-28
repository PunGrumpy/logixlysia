import { getStatusCode } from '../helpers/status'
import type { Options } from '../interfaces'
import { isRecord } from '../utils/is-record'
import { createErrorReporter, reportFormatError } from '../utils/report'
import { sanitizeLogText } from '../utils/sanitize'
import { getFileSink } from './file-sink'
import type { FileSinkOptions } from './file-sink'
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
  jsonLine?: string
}

const statusText = (status: unknown): string =>
  status === undefined || status === null ? '-' : String(getStatusCode(status))

const contextText = (context: unknown): string =>
  isRecord(context) && Object.keys(context).length > 0
    ? ` ${sanitizeLogText(context, Number.POSITIVE_INFINITY)}`
    : ''

const formatLine = ({
  data,
  jsonLine,
  level,
  options: { config },
  options,
  precomputed,
  request
}: LogToFileInput): string => {
  if (config?.fileFormat === 'json') {
    return `${jsonLine ?? formatJsonLine(level, data, request, precomputed, options)}\n`
  }
  const message = typeof data.message === 'string' ? data.message : ''
  const { durationMs, pathname, search, time = new Date() } = precomputed
  const target = config?.logQueryParams ? `${pathname}${search}` : pathname
  const head = `${time.toISOString()} ${level} ${request.method} ${sanitizeLogText(target, 1024)} ${statusText(data.status)} ${durationMs.toFixed(2)}ms`
  return `${head}${message ? ` ${sanitizeLogText(message)}` : ''}${contextText(data.context)}\n`
}

/**
 * What the file of a config needs. One for all its lines, as each holds it.
 * `source` is what the limit on stderr is kept for.
 */
export const fileOptions = (
  config: Options['config'],
  source = config
): FileSinkOptions => {
  const onError = config?.onError
  const reportFailure = (error: unknown): void =>
    reportFileError(error, onError, source)
  return {
    logDirMode: config?.logDirMode,
    logFileMode: config?.logFileMode,
    logRotation: config?.logRotation,
    onCloseError: reportFailure,
    onLostLine: reportFailure,
    onRotationError: error => reportRotationError(error, onError, source)
  }
}

/** Adds the line of a record to the file, and does not wait for the disk. */
export const addToFile = (
  input: LogToFileInput,
  options: FileSinkOptions
): void => {
  try {
    getFileSink(input.filePath).add(formatLine(input), options)
  } catch (error) {
    reportFormatError(error, input.options.config?.onError)
  }
}

/** Resolves once the line of a record is in the file. */
export const logToFile = async (input: LogToFileInput): Promise<void> => {
  const { config } = input.options
  if (!(config?.useTransportsOnly || config?.disableFileLogging)) {
    await getFileSink(input.filePath).write(
      formatLine(input),
      fileOptions(config)
    )
  }
}
