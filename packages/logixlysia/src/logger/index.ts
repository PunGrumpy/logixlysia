import type pino from 'pino'
import type pretty from 'pino-pretty'
import { resolveOptions } from '../config/resolve-options'
import { createRequestContextStore } from '../context/request-context'
import type { RequestContextStore } from '../context/request-context'
import type { InstanceRecord } from '../context/shared-request'
import type {
  Logger,
  LogLevel,
  Options,
  Pino,
  RequestInfo,
  StoreData
} from '../interfaces'
import { resolveSampling } from '../sampling'
import type { RequestOutcome } from '../sampling'
import { wantsColor } from '../utils/color'
import { elapsedMs } from '../utils/duration'
import { isObject } from '../utils/is-record'
import { buildPinoRedactPaths } from '../utils/redact'
import { NO_HOOKS, runBehind } from '../utils/report'
import { parseRequestUrlOnce } from '../utils/request-url'
import {
  createFormatContexts,
  toPinoPrettyTranslateTime
} from './create-logger'
import {
  emit,
  isExcludedRequest,
  isSuppressed,
  recordKey,
  resolveSinks
} from './emit'
import type { EmitOutcome, Sinks } from './emit'
import { handleHttpError } from './handle-http-error'
import { loadPino, loadPretty } from './load-pino.cjs'
import { maskPinoKeys } from './pino-key-mask'

const NO_CONTEXT: Readonly<Record<string, unknown>> = Object.freeze({})

type PinoHooks = NonNullable<pino.LoggerOptions['hooks']>

const PINO_SERIALIZERS = Symbol.for('pino.serializers')

// pino hands a top-level key to its serializer, and `errorKey` to the `err`
// serializer when it has none of its own.
const serializedBy = (
  logger: object,
  errorKey: string
): ((key: string) => boolean) => {
  const serializers = (logger as Record<symbol, unknown>)[PINO_SERIALIZERS] as
    | Record<string, unknown>
    | undefined
  return key =>
    Boolean(serializers?.[key]) ||
    (key === errorKey && Boolean(serializers?.err))
}

const keyMaskingHooks = (
  hooks: PinoHooks | undefined,
  extraKeys: readonly string[] | undefined,
  errorKey: string
): PinoHooks => {
  const userLogMethod = hooks?.logMethod
  return {
    ...hooks,
    logMethod(args, method, level) {
      const enteredSerializers = serializedBy(this, errorKey)
      // A user's hook may reorder the arguments, so the mask runs on what it
      // finally passes to pino.
      const masked = function masked(this: unknown, ...passed: unknown[]) {
        if (passed.length > 0) {
          // The hook may call `method` with another logger as `this`, and
          // pino then uses that logger's serializers.
          const isSerialized = isObject(this)
            ? serializedBy(this, errorKey)
            : enteredSerializers
          passed[0] = maskPinoKeys(passed[0], extraKeys, isSerialized)
        }
        return (method as (...args: unknown[]) => unknown).apply(this, passed)
      }
      if (userLogMethod) {
        userLogMethod.call(this, args, masked, level)
        return
      }
      masked.apply(this, args)
    }
  }
}

const autoRedactOptions = (
  config: Options['config'],
  pinoOptions: pino.LoggerOptions,
  errorKey: string
): pino.LoggerOptions =>
  config?.autoRedact === true && pinoOptions.redact === undefined
    ? {
        hooks: keyMaskingHooks(pinoOptions.hooks, config?.redactKeys, errorKey),
        redact: {
          censor: '[REDACTED]',
          paths: buildPinoRedactPaths(config?.redactKeys)
        }
      }
    : {}

const createLazyPino = (
  config: Options['config'],
  pinoFactory: typeof pino | undefined
): Pino => {
  const pinoConfig = config?.pino
  const {
    errorKey: pinoErrorKey,
    messageKey: pinoMessageKey,
    prettyPrint,
    ...pinoOptions
  } = pinoConfig ?? {}

  const prettyPrintOptions = isObject(prettyPrint) ? prettyPrint : undefined

  const enablePrettyPrint =
    prettyPrint === true || prettyPrintOptions !== undefined

  const shouldPrettyPrint =
    enablePrettyPrint && pinoOptions.transport === undefined

  const messageKey =
    (prettyPrintOptions?.messageKey as string | undefined) ?? pinoMessageKey
  const errorKey =
    (prettyPrintOptions?.errorKey as string | undefined) ?? pinoErrorKey
  // Only pass keys that are set: an explicit `undefined` overrides pino's
  // `msg`/`err` defaults and writes messages under an "undefined" key.
  const outputKeys = {
    ...(errorKey === undefined ? {} : { errorKey }),
    ...(messageKey === undefined ? {} : { messageKey })
  }

  const basePinoOptions = {
    ...pinoOptions,
    ...outputKeys,
    level: pinoOptions.level ?? 'info',
    ...autoRedactOptions(config, pinoOptions, errorKey ?? 'err')
  }

  const prettyStream = (): ReturnType<typeof pretty> => {
    const translateTime = config?.timestamp?.translateTime
    return loadPretty()({
      colorize: wantsColor('stdout'),
      translateTime: translateTime
        ? toPinoPrettyTranslateTime(translateTime)
        : translateTime,
      ...prettyPrintOptions,
      ...outputKeys
    } as Record<string, unknown>)
  }

  let realPino: Pino | undefined

  const getPino = (): Pino => {
    if (!realPino) {
      const factory = pinoFactory ?? loadPino()
      realPino = shouldPrettyPrint
        ? factory(basePinoOptions, prettyStream())
        : factory({
            ...basePinoOptions,
            transport: pinoOptions.transport
          })
    }
    return realPino
  }

  // Elysia's `state()` ignores an object with no own enumerable keys, so the
  // target carries one; the traps below forward everything to the real pino
  // once it exists and never construct it just to enumerate.
  const target = { level: undefined } as unknown as Pino
  const lazyPino = new Proxy(target, {
    get(_target, prop) {
      // Elysia reads the tag to decide whether to merge a later plugin's
      // state into this object; a tagged value is stored by reference.
      if (prop === Symbol.toStringTag) {
        return 'Pino'
      }
      const real = getPino()
      const value = (real as unknown as Record<string | symbol, unknown>)[prop]
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(real)
        : value
    },
    getOwnPropertyDescriptor: (base, prop) =>
      Object.getOwnPropertyDescriptor(realPino ?? base, prop),
    has: (_target, prop) => prop in (getPino() as object),
    ownKeys: base => Reflect.ownKeys(realPino ?? base),
    set(_target, prop, value) {
      ;(getPino() as unknown as Record<string | symbol, unknown>)[prop] = value
      return true
    }
  })

  if (config?.pino !== undefined) {
    getPino()
  }

  return lazyPino
}

/** The logger the plugin builds on: it also learns what sampling did. */
export interface PluginLogger extends Logger {
  beginRequest: (
    request: RequestInfo,
    dispatch?: InstanceRecord,
    stage?: 'before-begin'
  ) => void
  /** Returns the number of buffered records the tail verdict replayed. */
  finalizeRequest: (
    request: RequestInfo,
    store: StoreData & { dispatch?: InstanceRecord },
    status: number,
    error?: unknown
  ) => number
  log: (
    level: LogLevel,
    request: RequestInfo,
    data: Record<string, unknown>,
    store: StoreData
  ) => EmitOutcome
}

const buildLogger = (
  options: Options,
  pinoFactory: typeof pino | undefined,
  externalContextStore?: RequestContextStore,
  externalSinks?: Sinks
): PluginLogger => {
  const contextStore = externalContextStore ?? createRequestContextStore()
  const { config } = options
  const formatContexts = createFormatContexts(options)

  const lazyPino = createLazyPino(config, pinoFactory)

  const sinks = externalSinks ?? resolveSinks(config)
  const sampling = resolveSampling(
    config?.sampling,
    Math.random,
    config?.onError
  )

  const log = (
    level: LogLevel,
    request: RequestInfo,
    data: Record<string, unknown>,
    store: StoreData
  ): EmitOutcome =>
    emit({
      contextStore,
      data,
      formatContexts,
      level,
      options,
      request,
      sampling,
      sinks,
      store
    })

  const finalizeRequest = (
    request: RequestInfo,
    store: StoreData & { dispatch?: InstanceRecord },
    status: number,
    error?: unknown
  ): number => {
    if (!sampling || isExcludedRequest(sinks, request)) {
      return 0
    }

    const key = recordKey(contextStore, request, store.dispatch)
    const outcome: RequestOutcome = {
      context: config?.sampling?.tail?.keep
        ? contextStore.getContext(key)
        : NO_CONTEXT,
      durationMs: elapsedMs(store.beforeTime),
      method: request.method,
      pathname: parseRequestUrlOnce(request).pathname,
      status
    }
    if (error !== undefined) {
      outcome.error = error
    }

    const replayed = sampling.finalize(key, outcome)
    for (const record of replayed) {
      runBehind(record.hooksBehind ?? NO_HOOKS, emit, {
        contextStore,
        data: record.data,
        durationOverride: record.durationMs,
        formatContexts,
        level: record.level,
        loggedAt: record.loggedAt,
        options,
        replayed: true,
        request,
        sinks,
        store
      })
    }
    return replayed.length
  }

  const logWithContext = (
    level: LogLevel,
    request: RequestInfo,
    message: string,
    context?: Record<string, unknown>
  ): void => {
    if (isSuppressed(sinks, level, config?.logFilter, request)) {
      return
    }
    const store: StoreData = { beforeTime: process.hrtime.bigint() }
    log(level, request, { context, message }, store)
  }

  return {
    beginRequest: (request, dispatch, stage) => {
      if (sampling && !isExcludedRequest(sinks, request)) {
        const key = recordKey(contextStore, request, dispatch)
        if (stage === 'before-begin') {
          sampling.bufferBeforeBegin(key)
        } else {
          sampling.begin(key)
        }
      }
    },
    debug: (request, message, context) => {
      logWithContext('DEBUG', request, message, context)
    },
    error: (request, message, context) => {
      logWithContext('ERROR', request, message, context)
    },
    finalizeRequest,
    getContext: request => contextStore.getContext(request),
    handleHttpError: (request, error, store) => {
      handleHttpError(
        request,
        error,
        store,
        options,
        contextStore,
        sinks,
        formatContexts,
        sampling
      )
    },
    info: (request, message, context) => {
      logWithContext('INFO', request, message, context)
    },
    log,
    mergeContext: (request, partial) => {
      contextStore.mergeContext(request, partial)
    },
    pino: lazyPino,
    warn: (request, message, context) => {
      logWithContext('WARNING', request, message, context)
    }
  }
}

/** Applies the preset and validates `options`, as the plugin does. */
export const createLogger = (
  options: Options = {},
  pinoFactory?: typeof pino,
  externalContextStore?: RequestContextStore
): Logger =>
  buildLogger(resolveOptions(options), pinoFactory, externalContextStore)

/**
 * Plugin entry: shares one request-context store across the Elysia lifecycle.
 * Takes options the plugin has already passed through `resolveOptions`.
 */
export const createPluginLogger = (
  options: Options,
  contextStore: RequestContextStore,
  sinks?: Sinks
): PluginLogger => buildLogger(options, undefined, contextStore, sinks)
