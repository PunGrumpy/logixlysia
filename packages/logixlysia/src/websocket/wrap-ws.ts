import { types } from 'node:util'
import { keyOf } from '../context/request-context'
import type {
  ContextKey,
  RequestContextStore
} from '../context/request-context'
import type { Logger, Options, StoreData } from '../interfaces'
import { resolvePathFilter } from '../logger/path-filter'
import type { PathFilter } from '../logger/path-filter'
import { normalizeLoggedError } from '../utils/error'
import { isObject } from '../utils/is-record'
import { watchIterator } from '../utils/iterator'
import type { IterationFailure } from '../utils/iterator'
import { reportFormatError } from '../utils/report'
import { syntheticRequest } from '../utils/synthetic-request'

export interface WebSocketLike {
  /** Elysia 1.x hands a socket its context here. */
  readonly data?: { request?: unknown; store?: { logger?: Logger } }
  readonly id?: string
  readonly raw?: object
  /** Elysia 2 puts the context on the socket itself. */
  readonly request?: unknown
  readonly store?: { logger?: Logger }
}

export interface WsHandlerHooks<
  TMessage = unknown,
  TWs extends WebSocketLike = WebSocketLike
> {
  close?: (ws: TWs, code?: number, reason?: string) => unknown
  message?: (ws: TWs, message: TMessage) => unknown
  open?: (ws: TWs) => unknown
}

type Settle = (failure?: IterationFailure) => void

type WsHookKind = 'close' | 'message' | 'open'

const HOOK_LABEL: Record<WsHookKind, string> = {
  close: 'WebSocket closed',
  message: 'WebSocket message',
  open: 'WebSocket opened'
}

const HOOK_FAILURE_LABEL: Record<WsHookKind, string> = {
  close: 'WebSocket close hook failed',
  message: 'WebSocket message hook failed',
  open: 'WebSocket open hook failed'
}

/** What the hooks of one socket threw and logged. */
interface LoggedFailures {
  errors: WeakSet<object>
  /** Thrown values that are not objects, which a WeakSet cannot hold. */
  primitives: Set<unknown>
}

const loggedFailures = new WeakMap<Request, LoggedFailures>()
/** A long-lived socket must not keep them all. */
const MAX_PRIMITIVES = 32

const upgradeOf = (ws: WebSocketLike): Request | undefined => {
  const upgrade = ws.data?.request ?? ws.request
  return upgrade instanceof Request ? upgrade : undefined
}

const rememberFailure = (ws: WebSocketLike, error: unknown): void => {
  const upgrade = upgradeOf(ws)
  if (upgrade === undefined) {
    return
  }
  let logged = loggedFailures.get(upgrade)
  if (logged === undefined) {
    logged = { errors: new WeakSet(), primitives: new Set() }
    loggedFailures.set(upgrade, logged)
  }
  if (isObject(error)) {
    logged.errors.add(error)
    return
  }
  if (logged.primitives.size >= MAX_PRIMITIVES) {
    logged.primitives.clear()
  }
  logged.primitives.add(error)
}

/**
 * Whether a hook of this socket logged the failure on a line of its own. Elysia
 * also hands it to the plugin's `onError` with the upgrade request: before that
 * is answered when an `open` hook throws at once, and after it otherwise.
 */
export const isLoggedFailure = (upgrade: Request, error: unknown): boolean => {
  const logged = loggedFailures.get(upgrade)
  if (logged === undefined) {
    return false
  }
  return isObject(error)
    ? logged.errors.has(error)
    : logged.primitives.has(error)
}

const payloadTypeOf = (message: unknown): string => {
  try {
    if (message instanceof ArrayBuffer || ArrayBuffer.isView(message)) {
      return 'binary'
    }
  } catch {
    // A revoked Proxy throws on `instanceof`; it is still an object.
  }
  return typeof message
}

// Only a generator exactly as a `function*` of this realm made it is watched:
// properties of its own, or on its function's `prototype`, can change how it
// iterates, and Elysia calls both `next()` and the iterator method. Watching
// gives it methods, which a frozen one refuses.
const isPlainGenerator = (value: unknown): value is Generator => {
  try {
    return (
      types.isGeneratorObject(value) &&
      value instanceof Object &&
      Object.isExtensible(value) &&
      typeof value.next === 'function' &&
      [value, Object.getPrototypeOf(value)].every(
        it => Reflect.ownKeys(it).length === 0
      )
    )
  } catch {
    // Its prototype is a Proxy that throws; it is handed on as it is.
    return false
  }
}

type SettleValue = (value: unknown, done: Settle) => unknown

const settleNow: SettleValue = (value, done) => {
  done()
  return value
}

// Used for a hook's direct result and for what a Promise resolved to, since
// Elysia iterates a generator in either case. A generator runs after the hook
// returns, so its line waits for the last value.
const settleValue: SettleValue = (value, done) => {
  if (isPlainGenerator(value)) {
    watchIterator(value, { onEnd: done })
    return value
  }
  return settleNow(value, done)
}

const settleHook = async (
  pending: Promise<unknown>,
  done: Settle,
  settle: SettleValue
): Promise<unknown> => {
  let value: unknown
  try {
    value = await pending
  } catch (error) {
    done({ error })
    throw error
  }
  return settle(value, done)
}

// `instanceof Promise` is the test Elysia uses (`createHandleWSResponse`).
// A revoked Proxy throws on it; that value is not a Promise, and the throw
// must not replace the hook's result.
const isPromise = (value: unknown): boolean => {
  try {
    return value instanceof Promise
  } catch {
    return false
  }
}

/**
 * Runs a hook and hands its result back to Elysia in a form it treats the same
 * way, so a returned value is sent, a generator is iterated and a rejection
 * reaches Elysia's catch. The lifecycle line is written once the result has
 * settled.
 */
const aroundHook = (
  run: () => unknown,
  done: Settle,
  settle: SettleValue = settleValue
): unknown => {
  let result: unknown
  try {
    result = run()
  } catch (error) {
    done({ error })
    throw error
  }
  return isPromise(result)
    ? settleHook(result as Promise<unknown>, done, settle)
    : settle(result, done)
}

export const createWsHandlerWrapper = (
  options: Options,
  logger: Logger,
  contextStore: RequestContextStore,
  pathFilter: PathFilter | undefined = resolvePathFilter(
    options.config?.logFilter
  )
) => {
  const wsTimings = new WeakMap<ContextKey, bigint>()
  const wsRequestIds = new WeakMap<ContextKey, string>()
  // Elysia keeps pulling a message hook's generator after the socket closes,
  // so its line can come after the close has cleared the context.
  const closedContexts = new WeakMap<
    ContextKey,
    Readonly<Record<string, unknown>>
  >()
  // One for each path, and per plugin: they lead back to the app.
  const requests = new Map<string, Request>()

  const requestFor = (path: string): Request => {
    let request = requests.get(path)
    if (!request) {
      request = syntheticRequest('WS', path)
      requests.set(path, request)
    }
    return request
  }

  /** Whether the path filter let the line through. */
  const logWs = (
    ws: WebSocketLike,
    key: ContextKey,
    path: string,
    kind: WsHookKind,
    extra: Record<string, unknown> | undefined,
    failure: IterationFailure | undefined
  ): boolean => {
    const request = requestFor(path)
    if (pathFilter?.excludes(request)) {
      return false
    }
    const store: StoreData = {
      beforeTime: wsTimings.get(key) ?? process.hrtime.bigint()
    }
    const requestId = wsRequestIds.get(key)
    const context = {
      ...closedContexts.get(key),
      ...contextStore.peekContext(ws),
      ...extra,
      ...(requestId !== undefined && { requestId }),
      wsId: ws.id
    }

    if (!failure) {
      logger.log(
        'INFO',
        request,
        { context, message: HOOK_LABEL[kind], status: 200 },
        store
      )
      return true
    }
    // No status: a failed hook sends the client none, as with a line from
    // `log.error`. The message names the hook and the error, since a file
    // line shows no `error` field.
    const { error, message: cause } = normalizeLoggedError(
      failure.error,
      options.config?.logErrorPayload === true,
      options.config?.autoRedact === true
    )
    const label = HOOK_FAILURE_LABEL[kind]
    logger.log(
      'ERROR',
      request,
      {
        context,
        error,
        message: cause === '' ? label : `${label}: ${cause}`
      },
      store
    )
    return true
  }

  // Runs while the hook's own result or error is on its way to Elysia, so a
  // failure here, as of a socket that cannot be read, never takes its place.
  const guarded = (work: () => void): void => {
    try {
      work()
    } catch (failure) {
      reportFormatError(failure, options.config?.onError)
    }
  }

  const writeLine = (
    ws: WebSocketLike,
    key: ContextKey,
    path: string,
    kind: WsHookKind,
    failure: IterationFailure | undefined,
    extra?: Record<string, unknown>
  ): void => {
    guarded(() => {
      if (
        options.config?.disableWebSocketLogging !== true &&
        logWs(ws, key, path, kind, extra, failure) &&
        failure
      ) {
        rememberFailure(ws, failure.error)
      }
    })
    guarded(() => {
      if (closedContexts.has(key)) {
        // Whatever was merged after the close went into the line above.
        contextStore.clearContext(ws)
      }
    })
  }

  return <
    TMessage,
    TWs extends WebSocketLike,
    const THooks extends WsHandlerHooks<TMessage, TWs>
  >(
    path: string,
    hooks: THooks
  ): THooks => {
    if (typeof path !== 'string') {
      throw new TypeError(
        "logixlysia: wrapWs(path, hooks) expects the route path first, e.g. plugin.wrapWs('/chat', { open(ws) {} })"
      )
    }
    return {
      ...hooks,
      close(ws, code, reason) {
        return aroundHook(
          () => hooks.close?.(ws, code, reason),
          failure => {
            guarded(() => {
              const key = keyOf(ws)
              writeLine(ws, key, path, 'close', failure, {
                ...(code !== undefined && { code }),
                ...(reason !== undefined && { reason })
              })
              // The open time stays, for a message line written after this one.
              closedContexts.set(key, contextStore.peekContext(ws))
              contextStore.clearContext(ws)
            })
          },
          // Elysia may never pull a generator returned here (it stops at a
          // frame it cannot send), and the close must not wait on it.
          settleNow
        )
      },
      message(ws, message) {
        // Read now: the hook may change or revoke the message it is given.
        const extra = { payloadType: payloadTypeOf(message) }
        return aroundHook(
          () => hooks.message?.(ws, message),
          failure => {
            if (options.config?.disableWebSocketLogging !== true) {
              guarded(() => {
                writeLine(ws, keyOf(ws), path, 'message', failure, extra)
              })
            }
          }
        )
      },
      open(ws) {
        const key = keyOf(ws)
        wsTimings.set(key, process.hrtime.bigint())
        closedContexts.delete(key)
        const upgrade = upgradeOf(ws)
        const requestId = upgrade && contextStore.peekContext(upgrade).requestId
        if (typeof requestId === 'string') {
          wsRequestIds.set(key, requestId)
        } else {
          wsRequestIds.delete(key)
        }
        return aroundHook(
          () => hooks.open?.(ws),
          failure => {
            writeLine(ws, key, path, 'open', failure)
          }
        )
      }
    } as THooks
  }
}
