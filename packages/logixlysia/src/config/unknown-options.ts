import type {
  LogFilter,
  LogixlysiaConfig,
  LogRotationConfig,
  Options,
  RequestIdConfig,
  SamplingConfig,
  TailSamplingConfig
} from '../types/config'
import { isPlainObject } from '../utils/is-record'

/** A method is called on the object that holds it, and can read any field of it. */
interface Names {
  [name: string]: Names | 'method' | null
}

const OPTIONS: Names = {
  config: {
    autoRedact: null,
    consoleFormat: null,
    contextDepth: null,
    customLogFormat: null,
    disableFileLogging: null,
    disableInternalLogger: null,
    disableWebSocketLogging: null,
    enrichers: null,
    fileFormat: null,
    flushTimeoutMs: null,
    ip: null,
    logDirMode: null,
    logErrorPayload: null,
    logFileMode: null,
    logFilePath: null,
    logFilter: {
      accessLine: { exclude: null, include: null },
      exclude: null,
      include: null,
      level: null
    } satisfies Record<keyof LogFilter, Names | null>,
    logQueryParams: null,
    logRotation: {
      compress: null,
      compression: null,
      interval: null,
      maxFiles: null,
      maxSize: null
    } satisfies Record<keyof LogRotationConfig, null>,
    onError: null,
    pino: null,
    redactKeys: null,
    redactPatterns: null,
    requestId: {
      enabled: null,
      generator: 'method',
      header: null
    } satisfies Record<keyof RequestIdConfig, Names[string]>,
    sampling: {
      head: null,
      maxBufferedPerRequest: null,
      tail: {
        durationMs: null,
        keep: 'method',
        paths: null,
        status: null
      } satisfies Record<keyof TailSamplingConfig, Names[string]>
    } satisfies Record<keyof SamplingConfig, Names | null>,
    service: null,
    showContextTree: null,
    showStartupMessage: null,
    slowThreshold: null,
    startupMessageFormat: null,
    timestamp: { translateTime: null },
    transports: null,
    useAsyncLocalStorage: null,
    useColors: null,
    useTransportsOnly: null,
    verySlowThreshold: null,
    waitUntil: null
  } satisfies Record<keyof LogixlysiaConfig, Names | null>,
  preset: null
} satisfies Record<keyof Options, Names | null>

const pathsIn = (names: Names, parent = ''): string[] =>
  Object.entries(names).flatMap(([name, inner]) => [
    `${parent}${name}`,
    ...(isPlainObject(inner) ? pathsIn(inner, `${parent}${name}.`) : [])
  ])

const nameOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1)

const editDistance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, column) => column)
  for (const [index, letter] of [...a].entries()) {
    const next = [index + 1]
    for (let column = 1; column <= b.length; column += 1) {
      next[column] = Math.min(
        (next[column - 1] as number) + 1,
        (row[column] as number) + 1,
        (row[column - 1] as number) + (letter === b[column - 1] ? 0 : 1)
      )
    }
    row = next
  }
  return row[b.length] as number
}

const LETTERS_PER_TYPO = 3

const closestOption = (key: string, parent: string): string | undefined => {
  const paths = pathsIn(OPTIONS)
  const beside = paths.filter(path => path === `${parent}${nameOf(path)}`)
  let closest: string | undefined
  let limit = key.length / LETTERS_PER_TYPO
  for (const path of [...beside, ...paths]) {
    const distance = editDistance(key.toLowerCase(), nameOf(path).toLowerCase())
    if (distance < limit) {
      closest = path
      limit = distance
    }
  }
  return closest
}

export const warnUnknownOptions = (
  options: unknown,
  names = OPTIONS,
  parent = ''
): void => {
  // An instance of a class has fields of its own.
  if (!isPlainObject(options)) {
    return
  }
  const hasMethod = Object.entries(names).some(
    ([name, kind]) => kind === 'method' && options[name] !== undefined
  )
  for (const [key, value] of Object.entries(options)) {
    if (!Object.hasOwn(names, key)) {
      const closest = closestOption(key, parent)
      if (hasMethod && !closest) {
        continue
      }
      const advice = closest
        ? `did you mean "${closest}"?`
        : `use one of ${Object.keys(names).join(', ')}`
      console.warn(
        `logixlysia: unknown option ${JSON.stringify(`${parent}${key}`)} has no effect; ${advice}`
      )
      continue
    }
    const inner = names[key]
    if (isPlainObject(inner)) {
      warnUnknownOptions(value, inner, `${parent}${key}.`)
    }
  }
}
