import { isLogLevel } from '../helpers/level'
import type {
  LogFilter,
  LogixlysiaConfig,
  LogPreset,
  Options,
  SamplingConfig
} from '../interfaces'
import { requestIdHeaderName } from '../middleware/request-id'
import { resolveRates } from '../sampling'
import { compileGlob } from '../sampling/glob'
import { describeType } from '../utils/describe'
import { isObject } from '../utils/is-record'
import { parseInterval, parseRetention, parseSize } from '../utils/rotation'
import { warnUnknownOptions } from './unknown-options'

const invalid = (problem: string, ErrorType: ErrorConstructor = Error): Error =>
  new ErrorType(`logixlysia: invalid ${problem}`)

/** What a set option must be, and how an error shows another value. */
interface Rule {
  expected: string
  isValid: (value: unknown) => boolean
  show: (value: unknown) => string
}

/** A rule whose text names each type it takes, as `describeType` writes it. */
const ofType = (expected: string): Rule => ({
  expected,
  isValid: value => expected.includes(describeType(value)),
  show: describeType
})

const FUNCTION = ofType('a function')
const OBJECT = ofType('an object')
const STRING = ofType('a string')

const check = (
  name: string,
  value: unknown,
  { expected, isValid, show }: Rule,
  ErrorType?: ErrorConstructor
): void => {
  if (value !== undefined && !isValid(value)) {
    throw invalid(`${name} must be ${expected}, got ${show(value)}`, ErrorType)
  }
}

const isNonNegativeNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

const isCount = (value: unknown): value is number =>
  isNonNegativeNumber(value) && Number.isInteger(value)

const validateLogRotation = ({ logRotation }: LogixlysiaConfig): void => {
  if (!logRotation) {
    return
  }

  try {
    if (logRotation.maxSize !== undefined) {
      parseSize(logRotation.maxSize)
    }
    if (logRotation.maxFiles !== undefined) {
      parseRetention(logRotation.maxFiles)
    }
    if (logRotation.interval !== undefined) {
      parseInterval(logRotation.interval)
    }
    if (
      logRotation.compression !== undefined &&
      logRotation.compression !== 'gzip'
    ) {
      throw new Error(
        `logRotation.compression must be 'gzip', which is also the default when compress is true; set compress to false to turn compression off, got '${String(logRotation.compression)}'`
      )
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`logixlysia: invalid logRotation config — ${message}`, {
      cause: error
    })
  }

  // A warning, not an error: an app with such a config starts today.
  const { compress, interval, maxFiles, maxSize } = logRotation
  if (
    maxSize === undefined &&
    interval === undefined &&
    (maxFiles !== undefined || compress === true)
  ) {
    console.warn(
      'logixlysia: logRotation never rotates the file without maxSize or interval, so maxFiles and compress have no effect'
    )
  }
}

const isGlobList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.every(entry => typeof entry === 'string' && entry.length > 0)

/** How a glob starts that can match a path. */
const PATH_START_REGEX = /^[/*?]/u

const checkGlobs = (name: string, globs: readonly string[]): void => {
  for (const glob of globs) {
    try {
      compileGlob(glob)
    } catch (error) {
      throw invalid(`${name}: '${glob}' — ${(error as Error).message}`)
    }
    if (!PATH_START_REGEX.test(glob)) {
      console.warn(
        `logixlysia: ${name}: '${glob}' matches nothing, because a path starts with '/'; use '/${glob}'`
      )
    }
  }
}

const validateTailSampling = (
  tail: SamplingConfig['tail'],
  head: SamplingConfig['head']
): void => {
  if (tail?.status !== undefined && !isNonNegativeNumber(tail.status)) {
    throw invalid('sampling config — tail.status must be a non-negative number')
  }
  if (tail?.durationMs !== undefined && !isNonNegativeNumber(tail.durationMs)) {
    throw invalid(
      'sampling config — tail.durationMs must be a non-negative number'
    )
  }
  if (tail?.keep !== undefined && typeof tail.keep !== 'function') {
    throw invalid('sampling config — tail.keep must be a function')
  }
  if (tail?.paths === undefined) {
    return
  }
  if (!Array.isArray(tail.paths)) {
    throw invalid('sampling config — tail.paths must be an array')
  }
  if (!isGlobList(tail.paths)) {
    throw invalid(
      'sampling config — tail.paths must contain non-empty glob strings'
    )
  }
  // The tail globs are compiled only when head sampling drops records, the
  // same rule resolveSampling uses, so a config that starts without a head
  // rate is not rejected for a glob that is never compiled.
  if (resolveRates(head)) {
    checkGlobs('sampling config — tail.paths', tail.paths)
  }
}

const validateSampling = ({ sampling }: LogixlysiaConfig): void => {
  if (!sampling) {
    return
  }

  for (const [level, rate] of Object.entries(sampling.head ?? {})) {
    if (!isLogLevel(level)) {
      throw invalid(
        `sampling config — head.${level} is not a valid level (must be DEBUG, INFO, WARNING, or ERROR)`
      )
    }
    if (rate === undefined) {
      continue
    }
    if (!(isNonNegativeNumber(rate) && rate <= 100)) {
      throw invalid(
        `sampling config — head.${level} must be a number between 0 and 100`
      )
    }
  }

  validateTailSampling(sampling.tail, sampling.head)

  const { maxBufferedPerRequest } = sampling
  if (maxBufferedPerRequest !== undefined && !isCount(maxBufferedPerRequest)) {
    throw invalid(
      'sampling config — maxBufferedPerRequest must be a non-negative integer'
    )
  }
}

const FORMAT: Rule = {
  expected: "'json' or 'text'",
  isValid: value => value === 'json' || value === 'text',
  show: JSON.stringify
}

const THRESHOLD: Rule = {
  expected: 'a finite non-negative number',
  isValid: isNonNegativeNumber,
  show: value => `${value}`
}

const validateFormatting = (config: LogixlysiaConfig): void => {
  const { slowThreshold: slow, timestamp, verySlowThreshold: verySlow } = config
  check('formatting config — consoleFormat', config.consoleFormat, FORMAT)
  check('formatting config — fileFormat', config.fileFormat, FORMAT)
  check('formatting config — customLogFormat', config.customLogFormat, STRING)
  check('formatting config — timestamp', timestamp, OBJECT)
  const translateTime = timestamp?.translateTime
  check('formatting config — timestamp.translateTime', translateTime, STRING)
  check('formatting config — slowThreshold', slow, THRESHOLD)
  check('formatting config — verySlowThreshold', verySlow, THRESHOLD)
  if (slow !== undefined && verySlow !== undefined && slow > verySlow) {
    throw invalid(
      `formatting config — slowThreshold (${slow}) must not exceed verySlowThreshold (${verySlow})`
    )
  }
}

const validateLogFilterPaths = (
  lists: LogFilter['accessLine'],
  prefix = ''
): void => {
  for (const key of ['include', 'exclude'] as const) {
    const globs: unknown = lists?.[key]
    if (globs === undefined) {
      continue
    }
    const name = `logFilter config — ${prefix}${key}`
    if (!isGlobList(globs)) {
      throw invalid(`${name} must be an array of non-empty glob strings`)
    }
    checkGlobs(name, globs)
  }
}

const validateLogFilter = ({ logFilter }: LogixlysiaConfig): void => {
  check('logFilter config — logFilter', logFilter, OBJECT)
  check('logFilter config — level', logFilter?.level, {
    expected: 'an array of DEBUG, INFO, WARNING or ERROR',
    isValid: level => Array.isArray(level) && level.every(isLogLevel),
    show: JSON.stringify
  })
  validateLogFilterPaths(logFilter?.accessLine, 'accessLine.')
  validateLogFilterPaths(logFilter)
}

/** The largest delay `setTimeout` honours; above it the timer fires after 1 ms. */
const MAX_TIMER_DELAY_MS = 2_147_483_647

/** Throws unless `value` is a delay `setTimeout` honours, from 0 to 2^31 - 1 ms. */
export const validateTimeoutMs = (name: string, value: number): void => {
  if (!(isNonNegativeNumber(value) && value <= MAX_TIMER_DELAY_MS)) {
    throw invalid(
      `output config — ${name} must be a finite number of milliseconds between 0 and ${MAX_TIMER_DELAY_MS}, got ${value}`
    )
  }
}

const validateOutput = (config: LogixlysiaConfig): void => {
  const { flushTimeoutMs, transports } = config
  check(
    'output config — transports',
    transports,
    ofType('an array of transports')
  )
  for (const [index, transport] of (transports ?? []).entries()) {
    const log: unknown = transport?.log
    if (typeof log !== 'function') {
      throw invalid(
        `output config — transports[${index}].log must be a function, got ${typeof log}`
      )
    }
    const minLevel: unknown = transport.minLevel
    if (minLevel !== undefined && !isLogLevel(minLevel)) {
      throw invalid(
        `output config — transports[${index}].minLevel must be DEBUG, INFO, WARNING or ERROR, got ${String(minLevel)}`
      )
    }
  }
  if (config.useTransportsOnly === true && !transports?.length) {
    throw invalid(
      'output config — useTransportsOnly is set but transports is empty; add a transport or remove useTransportsOnly'
    )
  }
  if (flushTimeoutMs !== undefined) {
    validateTimeoutMs('flushTimeoutMs', flushTimeoutMs)
  }
  check('output config — waitUntil', config.waitUntil, FUNCTION)
}

const validateEnrichers = ({ enrichers }: LogixlysiaConfig): void => {
  check('enrichers config — enrichers', enrichers, ofType('an array'))
  for (const [index, enricher] of (enrichers ?? []).entries()) {
    if (typeof enricher === 'function') {
      continue
    }
    const name = `enrichers config — enrichers[${index}]`
    if (!isObject(enricher)) {
      throw invalid(
        `${name} must be a function or an object with request or response functions, got ${describeType(enricher)}`
      )
    }
    check(`${name}.request`, enricher.request, FUNCTION)
    check(`${name}.response`, enricher.response, FUNCTION)
  }
}

/** RFC 9110 `token`: the characters a header field name may contain. */
const HEADER_NAME_REGEX = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u

const validateRequestId = ({ requestId }: LogixlysiaConfig): void => {
  const type = ofType('a boolean or an object')
  check('requestId config —', requestId, type, TypeError)
  if (typeof requestId !== 'object') {
    return
  }
  check(
    'requestId config — enabled',
    requestId.enabled,
    ofType('a boolean'),
    TypeError
  )
  check('requestId config — generator', requestId.generator, FUNCTION)
  if (requestId.header === undefined) {
    return
  }
  const header: unknown = requestId.header
  if (
    typeof header !== 'string' ||
    !HEADER_NAME_REGEX.test(requestIdHeaderName(header))
  ) {
    throw invalid(
      `requestId config — header must be a valid HTTP header name, got ${JSON.stringify(header)}`
    )
  }
}

/** `context.userId` or `request.headers.x-tenant`. */
const RECORD_PATH_REGEX =
  /^(?:context|request|error)\.(?:.*\.)?(?<leaf>[^.]+)$/iu

const validateRedactKeys = (config: LogixlysiaConfig): void => {
  const redactKeys: unknown = config.redactKeys
  if (redactKeys === undefined) {
    return
  }
  if (!Array.isArray(redactKeys)) {
    throw invalid(
      `redactKeys config — must be an array of strings, got ${describeType(redactKeys)}`,
      TypeError
    )
  }
  for (const [index, key] of redactKeys.entries()) {
    if (typeof key !== 'string') {
      throw invalid(
        `redactKeys config — redactKeys[${index}] must be a string, got ${describeType(key)}`,
        TypeError
      )
    }
    if (key.trim() === '') {
      throw invalid(`redactKeys config — redactKeys[${index}] is empty`)
    }
  }
  // A warning, not an error: one shared list under
  // `preset: isProd ? 'prod' : 'dev'` is a common setup.
  if (redactKeys.length > 0 && config.autoRedact !== true) {
    console.warn(
      'logixlysia: redactKeys has no effect without autoRedact: true'
    )
    return
  }
  // A key may hold a dot, as a flattened `user.email` does, so only an entry
  // that starts at one of a record's own objects reads as a path.
  for (const [index, key] of redactKeys.entries()) {
    const leaf = RECORD_PATH_REGEX.exec(key)?.groups?.leaf
    if (leaf !== undefined) {
      console.warn(
        `logixlysia: redactKeys[${index}] ${JSON.stringify(key)} is a key name, not a path; use ${JSON.stringify(leaf)}`
      )
    }
  }
}

/** Short texts a pattern is tried on, for an empty match that may need context (`\b`, a lookahead). */
const EMPTY_MATCH_SAMPLES = ['', 'a b'] as const

const toGlobalPattern = (entry: unknown): RegExp => {
  if (!(entry instanceof RegExp)) {
    throw invalid(
      `redactPatterns — expected a RegExp, got ${typeof entry}`,
      TypeError
    )
  }
  const flags = entry.flags.replaceAll('g', '').replaceAll('y', '')
  const pattern = new RegExp(entry.source, `${flags}g`)
  const canMatchNothing = EMPTY_MATCH_SAMPLES.some(sample =>
    [...sample.matchAll(pattern)].some(([match]) => match === '')
  )
  if (canMatchNothing) {
    throw invalid(`redactPatterns — ${entry.source} can match nothing`)
  }
  return pattern
}

/**
 * `replaceAll` throws on a non-global pattern and a sticky one silently
 * matches nothing, which would leak, so every pattern is rebuilt global and
 * non-sticky. Idempotent: a normalized pattern comes back with the same flags.
 */
const normalizeRedactPatterns = (config: LogixlysiaConfig): void => {
  const patterns: unknown = config.redactPatterns
  if (patterns === undefined) {
    return
  }
  if (!Array.isArray(patterns)) {
    throw invalid(
      `redactPatterns — expected an array of RegExp, got ${typeof patterns}`,
      TypeError
    )
  }
  if (patterns.length === 0) {
    return
  }
  if (config.autoRedact !== true) {
    throw invalid('redactPatterns — needs autoRedact: true')
  }
  config.redactPatterns = patterns.map(toGlobalPattern)
}

const VALID_PRESETS: ReadonlySet<LogPreset> = new Set(['dev', 'prod', 'json'])

const PRESET_DEFAULTS: Record<LogPreset, LogixlysiaConfig> = {
  dev: {
    pino: {
      prettyPrint: true
    },
    showContextTree: true,
    showStartupMessage: true,
    startupMessageFormat: 'banner',
    useColors: true
  },
  json: {
    consoleFormat: 'json',
    pino: {
      prettyPrint: false
    },
    showContextTree: false,
    showStartupMessage: false,
    useColors: false
  },
  prod: {
    autoRedact: true,
    consoleFormat: 'json',
    pino: {
      prettyPrint: false
    },
    requestId: true,
    showContextTree: false,
    showStartupMessage: false,
    useColors: false
  }
}

const mergeConfig = (
  base: LogixlysiaConfig,
  override: LogixlysiaConfig
): LogixlysiaConfig => ({
  ...base,
  ...Object.fromEntries(
    Object.entries(override).filter(([, value]) => value !== undefined)
  ),
  pino: {
    ...base.pino,
    ...override.pino,
    prettyPrint: override.pino?.prettyPrint ?? base.pino?.prettyPrint
  }
})

/** A dot goes into an option. */
const OPTION_TYPES = Object.entries({
  autoRedact: 'a boolean',
  disableFileLogging: 'a boolean',
  disableInternalLogger: 'a boolean',
  disableWebSocketLogging: 'a boolean',
  ip: 'a boolean',
  logErrorPayload: 'a boolean',
  logFilePath: 'a string',
  'logFilter.accessLine': 'an object',
  logQueryParams: 'a boolean',
  logRotation: 'an object',
  'logRotation.compress': 'a boolean',
  'logRotation.interval': 'a string',
  'logRotation.maxFiles': 'a number or a string',
  'logRotation.maxSize': 'a number or a string',
  onError: 'a function',
  sampling: 'an object',
  'sampling.head': 'an object',
  'sampling.tail': 'an object',
  service: 'a string',
  showContextTree: 'a boolean',
  showStartupMessage: 'a boolean',
  useAsyncLocalStorage: 'a boolean',
  useColors: 'a boolean',
  useTransportsOnly: 'a boolean'
}).map(([path, expected]) => {
  const keys = path.split('.')
  const name = `${keys[0]} config —${keys.length > 1 ? ` ${path}` : ''}`
  return { keys, name, path, rule: ofType(expected) }
})

/** `isProd && { … }` gives `false`, which for these can only mean off. */
const OFF_WHEN_FALSE = new Set([
  'logRotation',
  'sampling',
  'sampling.head',
  'sampling.tail'
])

/** Options in an object that count a `null` as unset; in any other it throws. */
const UNSET_WHEN_NULL = new Set([
  'logFilter.accessLine',
  'logRotation.compress',
  'sampling.head',
  'sampling.tail'
])

const validateOptionTypes = (config: LogixlysiaConfig): void => {
  for (const { keys, name, path, rule } of OPTION_TYPES) {
    let value: unknown = config
    for (const key of keys) {
      value = (value as Record<string, unknown> | null | undefined)?.[key]
    }
    const isUnset =
      (value === null && UNSET_WHEN_NULL.has(path)) ||
      (value === false && OFF_WHEN_FALSE.has(path))
    check(name, isUnset ? undefined : value, rule, TypeError)
  }
}

const MAX_FILE_MODE = 0o7777
const OCTAL_MODE = /^0*[0-7]{1,4}$/u

/** Another type is a `TypeError`, another value of the type a `RangeError`. */
interface ValueRule {
  expected: string
  isInRange: (value: unknown) => boolean
  types: string[]
}

const FILE_MODE: ValueRule = {
  expected: 'an integer from 0 to 0o7777 or a string of octal digits',
  isInRange: value =>
    typeof value === 'string'
      ? OCTAL_MODE.test(value)
      : isCount(value) && value <= MAX_FILE_MODE,
  types: ['number', 'string']
}

const OPTION_VALUES = {
  contextDepth: {
    expected: 'a non-negative integer or Infinity',
    isInRange: value => isCount(value) || value === Number.POSITIVE_INFINITY,
    types: ['number']
  },
  logDirMode: FILE_MODE,
  logFileMode: FILE_MODE,
  startupMessageFormat: {
    expected: "'simple' or 'banner'",
    isInRange: value => value === 'simple' || value === 'banner',
    types: ['string']
  }
} satisfies Partial<Record<keyof LogixlysiaConfig, ValueRule>>

const validateOptionValues = (config: LogixlysiaConfig): void => {
  for (const [option, rule] of Object.entries<ValueRule>(OPTION_VALUES)) {
    const value: unknown = config[option as keyof typeof OPTION_VALUES]
    if (value === undefined) {
      continue
    }
    const problem = `${option} config — must be ${rule.expected}, got`
    if (!rule.types.includes(typeof value)) {
      throw invalid(`${problem} ${describeType(value)}`, TypeError)
    }
    if (!rule.isInRange(value)) {
      const shown = typeof value === 'string' ? JSON.stringify(value) : value
      throw invalid(`${problem} ${shown}`, RangeError)
    }
  }
}

/**
 * `fs` accepts an octal string such as `'0640'`, which is what an environment
 * variable gives, so it is read here and the rest of the code gets a number.
 */
const normalizeFileModes = (config: LogixlysiaConfig): void => {
  for (const option of ['logDirMode', 'logFileMode'] as const) {
    const mode: unknown = config[option]
    if (typeof mode === 'string') {
      config[option] = Number.parseInt(mode, 8)
    }
  }
}

/**
 * Config read from JSON, YAML or the environment writes an unset option as
 * `null`, so a `null` must not override a preset value such as `autoRedact`.
 * `requestId: null` is kept so it fails validation, as it always has.
 */
const dropNullOptions = (config: Options['config']): Options['config'] =>
  config &&
  Object.fromEntries(
    Object.entries(config).filter(
      ([option, value]) => value !== null || option === 'requestId'
    )
  )

/** Applies preset defaults; explicit `config` keys override preset values. */
export const resolveOptions = (options: Options = {}): Options => {
  // `isProd && { … }` gives `false`, which counts as unset.
  check(
    'options —',
    options === null || options ? options : undefined,
    OBJECT,
    TypeError
  )
  const own = options.config || undefined
  check('options — config', own, OBJECT, TypeError)
  warnUnknownOptions(options)
  const { preset } = options
  if (preset && !VALID_PRESETS.has(preset)) {
    throw new Error(
      `logixlysia: invalid preset — preset must be one of ${[...VALID_PRESETS].map(name => `'${name}'`).join(', ')}, got '${String(preset)}'`
    )
  }

  const given = dropNullOptions(own)
  const resolved: Options = {
    ...options,
    config: preset ? mergeConfig(PRESET_DEFAULTS[preset], given ?? {}) : given
  }
  // Never the caller's own object, so the last two may write to it.
  const config = resolved.config ?? {}
  validateOptionTypes(config)
  validateLogRotation(config)
  validateSampling(config)
  validateFormatting(config)
  validateLogFilter(config)
  validateOutput(config)
  validateEnrichers(config)
  validateRequestId(config)
  validateRedactKeys(config)
  validateOptionValues(config)
  normalizeFileModes(config)
  normalizeRedactPatterns(config)
  return resolved
}
