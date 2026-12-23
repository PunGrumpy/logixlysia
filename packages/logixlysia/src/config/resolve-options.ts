import { isLogLevel } from '../helpers/level'
import type {
  LogFilter,
  LogPreset,
  Options,
  SamplingConfig
} from '../interfaces'
import { requestIdHeaderName } from '../middleware/request-id'
import { resolveRates } from '../sampling'
import { compileGlob } from '../sampling/glob'
import { parseInterval, parseRetention, parseSize } from '../utils/rotation'

const VALID_PRESETS: ReadonlySet<LogPreset> = new Set(['dev', 'prod', 'json'])

const validateLogRotation = (config: Options['config']): void => {
  const logRotation = config?.logRotation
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
}

const MAX_SAMPLING_RATE = 100

const isPercentage = (value: unknown): boolean =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= MAX_SAMPLING_RATE

const isNonNegativeNumber = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

/** The largest delay `setTimeout` honours; above it the timer fires after 1 ms. */
const MAX_TIMER_DELAY_MS = 2_147_483_647

const invalidSampling = (detail: string): never => {
  throw new Error(`logixlysia: invalid sampling config — ${detail}`)
}

const invalidFormatting = (detail: string): never => {
  throw new Error(`logixlysia: invalid formatting config — ${detail}`)
}

const invalidLogFilter = (detail: string): never => {
  throw new Error(`logixlysia: invalid logFilter config — ${detail}`)
}

const invalidOutput = (detail: string): never => {
  throw new Error(`logixlysia: invalid output config — ${detail}`)
}

const describeType = (value: unknown): string => {
  if (value === null) {
    return 'null'
  }
  return Array.isArray(value) ? 'array' : typeof value
}

const invalidEnrichers = (detail: string): never => {
  throw new Error(`logixlysia: invalid enrichers config — ${detail}`)
}

const checkGlobs = (
  globs: readonly string[],
  label: string,
  invalid: (detail: string) => never
): void => {
  for (const glob of globs) {
    try {
      compileGlob(glob)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      invalid(`${label}: '${glob}' — ${message}`)
    }
  }
}

const validateTailSampling = (
  tail: SamplingConfig['tail'],
  head: SamplingConfig['head']
): void => {
  if (tail?.status !== undefined && !isNonNegativeNumber(tail.status)) {
    invalidSampling('tail.status must be a non-negative number')
  }
  if (tail?.durationMs !== undefined && !isNonNegativeNumber(tail.durationMs)) {
    invalidSampling('tail.durationMs must be a non-negative number')
  }
  if (tail?.keep !== undefined && typeof tail.keep !== 'function') {
    invalidSampling('tail.keep must be a function')
  }
  if (tail?.paths !== undefined) {
    if (!Array.isArray(tail.paths)) {
      invalidSampling('tail.paths must be an array')
    }
    if (
      tail.paths.some(path => typeof path !== 'string' || path.length === 0)
    ) {
      invalidSampling('tail.paths must contain non-empty glob strings')
    }
    // The tail globs are compiled only when head sampling drops records, the
    // same rule resolveSampling uses, so a config that starts without a head
    // rate is not rejected for a glob that is never compiled.
    if (resolveRates(head)) {
      checkGlobs(tail.paths, 'tail.paths', invalidSampling)
    }
  }
}

const validateSampling = (config: Options['config']): void => {
  const sampling = config?.sampling
  if (!sampling) {
    return
  }

  for (const [level, rate] of Object.entries(sampling.head ?? {})) {
    if (!isLogLevel(level)) {
      invalidSampling(
        `head.${level} is not a valid level (must be DEBUG, INFO, WARNING, or ERROR)`
      )
    }
    if (!isPercentage(rate)) {
      invalidSampling(`head.${level} must be a number between 0 and 100`)
    }
  }

  validateTailSampling(sampling.tail, sampling.head)

  const { maxBufferedPerRequest } = sampling
  if (
    maxBufferedPerRequest !== undefined &&
    !(Number.isInteger(maxBufferedPerRequest) && maxBufferedPerRequest >= 0)
  ) {
    invalidSampling('maxBufferedPerRequest must be a non-negative integer')
  }
}

const validateCustomLogFormat = (config: Options['config']): void => {
  const customLogFormat: unknown = config?.customLogFormat
  if (customLogFormat !== undefined && typeof customLogFormat !== 'string') {
    invalidFormatting(
      `customLogFormat must be a string, got ${describeType(customLogFormat)}`
    )
  }
}

const validateTimestamp = (config: Options['config']): void => {
  const timestamp: unknown = config?.timestamp
  if (timestamp === undefined) {
    return
  }
  if (describeType(timestamp) !== 'object') {
    return invalidFormatting(
      `timestamp must be an object, got ${describeType(timestamp)}`
    )
  }
  const { translateTime } = timestamp as { translateTime?: unknown }
  if (translateTime !== undefined && typeof translateTime !== 'string') {
    invalidFormatting(
      `timestamp.translateTime must be a string, got ${describeType(translateTime)}`
    )
  }
}

const validateFormatting = (config: Options['config']): void => {
  const consoleFormat: unknown = config?.consoleFormat
  if (
    consoleFormat !== undefined &&
    consoleFormat !== 'json' &&
    consoleFormat !== 'text'
  ) {
    invalidFormatting(
      `consoleFormat must be 'json' or 'text', got ${JSON.stringify(consoleFormat)}`
    )
  }

  const fileFormat: unknown = config?.fileFormat
  if (
    fileFormat !== undefined &&
    fileFormat !== 'json' &&
    fileFormat !== 'text'
  ) {
    invalidFormatting(
      `fileFormat must be 'json' or 'text', got ${JSON.stringify(fileFormat)}`
    )
  }

  validateCustomLogFormat(config)
  validateTimestamp(config)

  const slowThreshold = config?.slowThreshold
  const verySlowThreshold = config?.verySlowThreshold

  if (slowThreshold !== undefined && !isNonNegativeNumber(slowThreshold)) {
    invalidFormatting(
      `slowThreshold must be a finite non-negative number, got ${slowThreshold}`
    )
  }
  if (
    verySlowThreshold !== undefined &&
    !isNonNegativeNumber(verySlowThreshold)
  ) {
    invalidFormatting(
      `verySlowThreshold must be a finite non-negative number, got ${verySlowThreshold}`
    )
  }
  if (
    slowThreshold !== undefined &&
    verySlowThreshold !== undefined &&
    slowThreshold > verySlowThreshold
  ) {
    invalidFormatting(
      `slowThreshold (${slowThreshold}) must not exceed verySlowThreshold (${verySlowThreshold})`
    )
  }
}

const validateLogFilterLevel = (level: unknown): void => {
  if (level === undefined) {
    return
  }

  const isKnownLevelList = Array.isArray(level) && level.every(isLogLevel)
  if (!isKnownLevelList) {
    invalidLogFilter(
      `level must be an array of DEBUG, INFO, WARNING or ERROR, got ${JSON.stringify(level)}`
    )
  }
}

const isGlobList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.every(entry => typeof entry === 'string' && entry.length > 0)

const validateLogFilterPaths = (
  lists: LogFilter['accessLine'],
  prefix = ''
): void => {
  for (const key of ['include', 'exclude'] as const) {
    const globs: unknown = lists?.[key]
    if (globs === undefined) {
      continue
    }
    const label = `${prefix}${key}`
    if (isGlobList(globs)) {
      checkGlobs(globs, label, invalidLogFilter)
    } else {
      invalidLogFilter(`${label} must be an array of non-empty glob strings`)
    }
  }
}

const validateLogFilter = (config: Options['config']): void => {
  const logFilter = config?.logFilter
  if (logFilter === undefined) {
    return
  }
  const type = describeType(logFilter)
  if (type !== 'object') {
    invalidLogFilter(`logFilter must be an object, got ${type}`)
  }
  validateLogFilterLevel(logFilter.level)
  validateLogFilterPaths(logFilter.accessLine, 'accessLine.')
  validateLogFilterPaths(logFilter)
}

const validateTransports = (config: Options['config']): void => {
  const transports: unknown = config?.transports
  if (transports === undefined) {
    return
  }
  if (!Array.isArray(transports)) {
    return invalidOutput(
      `transports must be an array of transports, got ${transports === null ? 'null' : typeof transports}`
    )
  }
  for (const [index, transport] of transports.entries()) {
    const log: unknown = (transport as { log?: unknown } | null | undefined)
      ?.log
    if (typeof log !== 'function') {
      invalidOutput(
        `transports[${index}].log must be a function, got ${typeof log}`
      )
    }
    const minLevel: unknown = (
      transport as { minLevel?: unknown } | null | undefined
    )?.minLevel
    if (minLevel !== undefined && !isLogLevel(minLevel)) {
      invalidOutput(
        `transports[${index}].minLevel must be DEBUG, INFO, WARNING or ERROR, got ${String(minLevel)}`
      )
    }
  }
}

const validateEnrichers = (config: Options['config']): void => {
  const enrichers: unknown = config?.enrichers
  if (enrichers === undefined) {
    return
  }
  if (!Array.isArray(enrichers)) {
    return invalidEnrichers(
      `enrichers must be an array, got ${describeType(enrichers)}`
    )
  }
  for (const [index, enricher] of enrichers.entries()) {
    if (typeof enricher === 'function') {
      continue
    }
    if (typeof enricher !== 'object' || enricher === null) {
      invalidEnrichers(
        `enrichers[${index}] must be a function or an object with request or response functions, got ${describeType(enricher)}`
      )
    }
    for (const phase of ['request', 'response'] as const) {
      const value: unknown = enricher[phase]
      if (value !== undefined && typeof value !== 'function') {
        invalidEnrichers(
          `enrichers[${index}].${phase} must be a function, got ${describeType(value)}`
        )
      }
    }
  }
}

/** Throws unless `value` is a delay `setTimeout` honours, from 0 to 2^31 - 1 ms. */
export const validateTimeoutMs = (name: string, value: number): void => {
  if (!(isNonNegativeNumber(value) && value <= MAX_TIMER_DELAY_MS)) {
    invalidOutput(
      `${name} must be a finite number of milliseconds between 0 and ${MAX_TIMER_DELAY_MS}, got ${value}`
    )
  }
}

const validateOutput = (config: Options['config']): void => {
  validateTransports(config)
  if (
    config?.useTransportsOnly === true &&
    (config.transports?.length ?? 0) === 0
  ) {
    invalidOutput(
      'useTransportsOnly is set but transports is empty; add a transport or remove useTransportsOnly'
    )
  }

  if (config?.flushTimeoutMs !== undefined) {
    validateTimeoutMs('flushTimeoutMs', config.flushTimeoutMs)
  }
  const waitUntil: unknown = config?.waitUntil
  if (waitUntil !== undefined && typeof waitUntil !== 'function') {
    invalidOutput(
      `waitUntil must be a function, got ${describeType(waitUntil)}`
    )
  }
}

/** RFC 9110 `token`: the characters a header field name may contain. */
const HEADER_NAME_REGEX = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u

const validateRequestId = (config: Options['config']): void => {
  const requestId = config?.requestId
  if (requestId === undefined || typeof requestId === 'boolean') {
    return
  }
  if (describeType(requestId) !== 'object') {
    throw new TypeError(
      `logixlysia: invalid requestId config — must be a boolean or an object, got ${describeType(requestId)}`
    )
  }
  const enabled: unknown = requestId.enabled
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    throw new TypeError(
      `logixlysia: invalid requestId config — enabled must be a boolean, got ${describeType(enabled)}`
    )
  }
  const generator: unknown = requestId.generator
  if (generator !== undefined && typeof generator !== 'function') {
    throw new Error(
      `logixlysia: invalid requestId config — generator must be a function, got ${describeType(generator)}`
    )
  }
  if (requestId.header === undefined) {
    return
  }
  const raw: unknown = requestId.header
  if (
    typeof raw !== 'string' ||
    !HEADER_NAME_REGEX.test(requestIdHeaderName(raw))
  ) {
    throw new Error(
      `logixlysia: invalid requestId config — header must be a valid HTTP header name, got ${JSON.stringify(raw)}`
    )
  }
}

const REDACT_KEYS_ERROR = 'logixlysia: invalid redactKeys config —'

/** `context.userId` or `request.headers.x-tenant`. */
const RECORD_PATH_REGEX =
  /^(?:context|request|error)\.(?:.*\.)?(?<leaf>[^.]+)$/iu

const validateRedactKeys = (config: Options['config']): void => {
  const redactKeys: unknown = config?.redactKeys
  if (redactKeys === undefined) {
    return
  }
  if (!Array.isArray(redactKeys)) {
    throw new TypeError(
      `${REDACT_KEYS_ERROR} must be an array of strings, got ${describeType(redactKeys)}`
    )
  }
  for (const [index, key] of redactKeys.entries()) {
    if (typeof key !== 'string') {
      throw new TypeError(
        `${REDACT_KEYS_ERROR} redactKeys[${index}] must be a string, got ${describeType(key)}`
      )
    }
    if (key.trim() === '') {
      throw new Error(`${REDACT_KEYS_ERROR} redactKeys[${index}] is empty`)
    }
  }
  // A warning, not an error: one shared list under
  // `preset: isProd ? 'prod' : 'dev'` is a common setup.
  if (redactKeys.length > 0 && config?.autoRedact !== true) {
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

const REDACT_PATTERNS_ERROR = 'logixlysia: invalid redactPatterns —'

/** Short texts a pattern is tried on, for an empty match that may need context (`\b`, a lookahead). */
const EMPTY_MATCH_SAMPLES = ['', 'a b'] as const

const toGlobalPattern = (entry: unknown): RegExp => {
  if (!(entry instanceof RegExp)) {
    throw new TypeError(
      `${REDACT_PATTERNS_ERROR} expected a RegExp, got ${typeof entry}`
    )
  }
  const flags = entry.flags.replaceAll('g', '').replaceAll('y', '')
  const pattern = new RegExp(entry.source, `${flags}g`)
  const canMatchNothing = EMPTY_MATCH_SAMPLES.some(sample =>
    [...sample.matchAll(pattern)].some(([match]) => match === '')
  )
  if (canMatchNothing) {
    throw new Error(
      `${REDACT_PATTERNS_ERROR} ${entry.source} can match nothing`
    )
  }
  return pattern
}

/**
 * `replaceAll` throws on a non-global pattern and a sticky one silently
 * matches nothing, which would leak, so every pattern is rebuilt global and
 * non-sticky. Idempotent: a normalized pattern comes back with the same flags.
 */
const normalizeRedactPatterns = (options: Options): Options => {
  const patterns: unknown = options.config?.redactPatterns
  if (patterns === undefined) {
    return options
  }
  if (!Array.isArray(patterns)) {
    throw new TypeError(
      `${REDACT_PATTERNS_ERROR} expected an array of RegExp, got ${typeof patterns}`
    )
  }
  if (patterns.length === 0) {
    return options
  }
  if (options.config?.autoRedact !== true) {
    throw new Error(`${REDACT_PATTERNS_ERROR} needs autoRedact: true`)
  }
  return {
    ...options,
    config: { ...options.config, redactPatterns: patterns.map(toGlobalPattern) }
  }
}

const PRESET_DEFAULTS: Record<LogPreset, NonNullable<Options['config']>> = {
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
  base: NonNullable<Options['config']>,
  config?: Options['config']
): NonNullable<Options['config']> => {
  const override = config ?? {}

  const defined = Object.fromEntries(
    Object.entries(override).filter(([, value]) => value !== undefined)
  ) as NonNullable<Options['config']>
  const merged: NonNullable<Options['config']> = { ...base, ...defined }

  if (base.pino || override.pino) {
    merged.pino = {
      ...base.pino,
      ...override.pino,
      ...(base.pino?.prettyPrint !== undefined ||
      override.pino?.prettyPrint !== undefined
        ? {
            prettyPrint: override.pino?.prettyPrint ?? base.pino?.prettyPrint
          }
        : {})
    }
  }

  return merged
}

/** A dot goes into an option. Each type is a word of `describeType`. */
const OPTION_TYPES = {
  autoRedact: 'boolean',
  disableFileLogging: 'boolean',
  disableInternalLogger: 'boolean',
  disableWebSocketLogging: 'boolean',
  ip: 'boolean',
  logErrorPayload: 'boolean',
  logFilePath: 'string',
  'logFilter.accessLine': 'object',
  logQueryParams: 'boolean',
  logRotation: 'object',
  'logRotation.compress': 'boolean',
  'logRotation.interval': 'string',
  'logRotation.maxFiles': 'number or a string',
  'logRotation.maxSize': 'number or a string',
  onError: 'function',
  sampling: 'object',
  'sampling.head': 'object',
  'sampling.tail': 'object',
  service: 'string',
  showContextTree: 'boolean',
  showStartupMessage: 'boolean',
  useAsyncLocalStorage: 'boolean',
  useColors: 'boolean',
  useTransportsOnly: 'boolean'
} as const

const validateOptionTypes = (config: Options['config']): void => {
  for (const [option, expected] of Object.entries(OPTION_TYPES)) {
    const keys = option.split('.')
    let value: unknown = config
    for (const key of keys) {
      value = (value as Record<string, unknown> | null | undefined)?.[key]
    }
    // `sampling.tail: null` counts as unset. A `null` that may not fails later.
    if (value === undefined || value === null) {
      continue
    }
    const type = describeType(value)
    if (!expected.includes(type)) {
      const name = keys.length > 1 ? `${option} ` : ''
      const article = expected === 'object' ? 'an' : 'a'
      throw new TypeError(
        `logixlysia: invalid ${keys[0]} config — ${name}must be ${article} ${expected}, got ${type}`
      )
    }
  }
}

const MAX_FILE_MODE = 0o7777
const OCTAL_MODE = /^0*[0-7]{1,4}$/u

type ValueCheck = 'valid' | 'wrong type' | 'out of range'

const checkStartupMessageFormat = (value: unknown): ValueCheck => {
  if (typeof value !== 'string') {
    return 'wrong type'
  }
  return value === 'simple' || value === 'banner' ? 'valid' : 'out of range'
}

const checkContextDepth = (value: unknown): ValueCheck => {
  if (typeof value !== 'number') {
    return 'wrong type'
  }
  return (Number.isInteger(value) || value === Number.POSITIVE_INFINITY) &&
    value >= 0
    ? 'valid'
    : 'out of range'
}

const checkFileMode = (value: unknown): ValueCheck => {
  if (typeof value === 'string') {
    return OCTAL_MODE.test(value) ? 'valid' : 'out of range'
  }
  if (typeof value !== 'number') {
    return 'wrong type'
  }
  return Number.isInteger(value) && value >= 0 && value <= MAX_FILE_MODE
    ? 'valid'
    : 'out of range'
}

const FILE_MODE_RULE = {
  check: checkFileMode,
  expected: 'an integer from 0 to 0o7777 or a string of octal digits'
}

const OPTION_VALUES = {
  contextDepth: {
    check: checkContextDepth,
    expected: 'a non-negative integer or Infinity'
  },
  logDirMode: FILE_MODE_RULE,
  logFileMode: FILE_MODE_RULE,
  startupMessageFormat: {
    check: checkStartupMessageFormat,
    expected: "'simple' or 'banner'"
  }
} as const

/** `JSON.stringify` writes `NaN` and `Infinity` as `null`. */
const showValue = (value: unknown): string =>
  typeof value === 'number' && !Number.isFinite(value)
    ? String(value)
    : JSON.stringify(value)

const validateOptionValues = (config: Options['config']): void => {
  for (const [option, { check, expected }] of Object.entries(OPTION_VALUES)) {
    const value: unknown = config?.[option as keyof typeof OPTION_VALUES]
    if (value === undefined) {
      continue
    }
    const result = check(value)
    const detail = `logixlysia: invalid ${option} config — must be ${expected}`
    if (result === 'wrong type') {
      throw new TypeError(`${detail}, got ${describeType(value)}`)
    }
    if (result === 'out of range') {
      throw new RangeError(`${detail}, got ${showValue(value)}`)
    }
  }
}

const FILE_MODE_OPTIONS = ['logDirMode', 'logFileMode'] as const

/**
 * `fs` accepts an octal string such as `'0640'`, which is what an environment
 * variable gives, so it is read here and the rest of the code gets a number.
 */
const normalizeFileModes = (options: Options): Options => {
  const parsed = FILE_MODE_OPTIONS.flatMap(option => {
    const mode: unknown = options.config?.[option]
    return typeof mode === 'string'
      ? [[option, Number.parseInt(mode, 8)] as const]
      : []
  })
  if (parsed.length === 0) {
    return options
  }
  return {
    ...options,
    config: { ...options.config, ...Object.fromEntries(parsed) }
  }
}

/**
 * Config read from JSON, YAML or the environment writes an unset option as
 * `null`, so a `null` must not override a preset value such as `autoRedact`.
 * `requestId: null` is kept so it fails validation, as it always has.
 */
const dropNullOptions = (config: Options['config']): Options['config'] =>
  config &&
  (Object.fromEntries(
    Object.entries(config).filter(
      ([option, value]) => value !== null || option === 'requestId'
    )
  ) as NonNullable<Options['config']>)

/** Applies preset defaults; explicit `config` keys override preset values. */
export const resolveOptions = (options: Options = {}): Options => {
  const { preset } = options
  if (preset && !VALID_PRESETS.has(preset)) {
    throw new Error(
      `logixlysia: invalid preset — preset must be one of ${[...VALID_PRESETS].map(name => `'${name}'`).join(', ')}, got '${String(preset)}'`
    )
  }

  const config = dropNullOptions(options.config)
  const resolved: Options = {
    ...options,
    config: preset ? mergeConfig(PRESET_DEFAULTS[preset], config) : config
  }

  validateOptionTypes(resolved.config)
  validateLogRotation(resolved.config)
  validateSampling(resolved.config)
  validateFormatting(resolved.config)
  validateLogFilter(resolved.config)
  validateOutput(resolved.config)
  validateEnrichers(resolved.config)
  validateRequestId(resolved.config)
  validateRedactKeys(resolved.config)
  validateOptionValues(resolved.config)
  return normalizeRedactPatterns(normalizeFileModes(resolved))
}
