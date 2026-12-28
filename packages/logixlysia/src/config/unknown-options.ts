import type {
  LogFilter,
  LogixlysiaConfig,
  LogRotationConfig,
  Options,
  RequestIdConfig,
  SamplingConfig,
  TailSamplingConfig
} from '../types/config'
import { isRecord } from '../utils/is-record'

/** The names an options object may hold, each with those of the object in it. */
interface Names {
  [name: string]: Names | null
}

// `satisfies` fails the typecheck when an option is added to a type only.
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
      generator: null,
      header: null
    } satisfies Record<keyof RequestIdConfig, null>,
    sampling: {
      head: null,
      maxBufferedPerRequest: null,
      tail: {
        durationMs: null,
        keep: null,
        paths: null,
        status: null
      } satisfies Record<keyof TailSamplingConfig, null>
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
    ...(inner ? pathsIn(inner, `${parent}${name}.`) : [])
  ])

const nameOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1)

/** How many letters must be added, removed or replaced to turn `a` into `b`. */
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

/** The option most like `key`, one beside it first, unless a third of it differs. */
const closestOption = (key: string, parent: string): string | undefined => {
  const paths = pathsIn(OPTIONS)
  const beside = paths.filter(path => path === `${parent}${nameOf(path)}`)
  let closest: string | undefined
  let limit = key.length / 3
  for (const path of [...beside, ...paths]) {
    const distance = editDistance(key.toLowerCase(), nameOf(path).toLowerCase())
    if (distance < limit) {
      closest = path
      limit = distance
    }
  }
  return closest
}

/** Warns of each name in `options` that the logger does not read. */
export const warnUnknownOptions = (
  options: unknown,
  names = OPTIONS,
  parent = ''
): void => {
  if (!isRecord(options)) {
    return
  }
  for (const [key, value] of Object.entries(options)) {
    if (!Object.hasOwn(names, key)) {
      const closest = closestOption(key, parent)
      const advice = closest
        ? `did you mean "${closest}"?`
        : `use one of ${Object.keys(names).join(', ')}`
      // A warning, not an error: an app that starts with a stray name today
      // must still start.
      console.warn(
        `logixlysia: unknown option ${JSON.stringify(`${parent}${key}`)} has no effect; ${advice}`
      )
      continue
    }
    const inner = names[key]
    if (inner) {
      warnUnknownOptions(value, inner, `${parent}${key}.`)
    }
  }
}
