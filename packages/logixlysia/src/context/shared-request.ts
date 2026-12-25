import { AsyncLocalStorage } from 'node:async_hooks'
import type { RequestScopedLogger } from '../interfaces'

/**
 * Elysia makes one for every dispatch and hands it to each hook in it. An app
 * can assign one `headers` object from every request, so that object stands for
 * no dispatch.
 */
export interface ResponseSet {
  headers: Record<string, string | number>
  status?: number | string
}

export interface ChosenRequestId {
  /** The header key, as the instance that chose the id spelled it. */
  header: string
  id: string
  /**
   * Whether `withRequestIdHeader` gives the response the id. In `set.headers`
   * the id is then hidden, so that an object without another header still
   * counts as empty for Elysia.
   */
  isStamped: boolean
}

/** What one plugin instance keeps for a dispatch. */
export interface InstanceRecord {
  shared: SharedRequest
}

/**
 * What every plugin instance shares about one dispatch of a Request. Elysia
 * often keeps the `onRequest` and the `wrap` of one instance alone (both dedupe
 * by plugin name), so another instance never sees its requests start. It opens
 * its request scope from its derive, closes it from its own route hooks, and
 * times it from the start the first instance saw.
 */
export interface SharedRequest {
  /**
   * What the client got, as the wrap of one instance saw it, for another that
   * writes the line from its hooks. They do not see it all.
   */
  answer?: { headers?: Headers; status: number }
  /**
   * The logger current when the hook path entered the request's scope, `null`
   * for none, given back when it leaves: `enterWith` runs in the caller's async
   * context, which for `app.handle()` from another handler is that handler's.
   * Set by the first instance, so all of them give back the same one. Held
   * weakly, because in a loop of such calls it is that of the request before,
   * which has one of its own.
   */
  callerLogger?: WeakRef<RequestScopedLogger> | null
  /** What its hooks get. Elysia keeps in there what it makes the answer of. */
  context?: {
    readonly error?: unknown
    readonly responseValue?: unknown
    readonly status?: unknown
  }
  /**
   * Its `error` when the handler had answered, which can be a field of the app.
   */
  contextError?: unknown
  /** Of the instance whose `log` the handler of the route gets. */
  handlerRecord?: InstanceRecord
  /**
   * Those of the same Request that started while this went on: the last one of
   * each app, under every instance on that app.
   */
  inners?: Record<string, SharedRequest>
  /** One key for each instance of the app. */
  instances?: object
  /** `log.discard()` was called, on the `log` of any instance. */
  isDiscarded: boolean
  /**
   * Of an app with `aot: false`. Elysia 1.x then puts the status of an error in
   * `set` only after the last error hook.
   */
  isDynamic: boolean
  /** An instance has closed its record. */
  isOver: boolean
  isUpgraded: boolean
  /**
   * What the error hook last ran for, an object as a `WeakRef`: a `Response`
   * that was thrown would otherwise keep what keeps it.
   */
  lastError?: unknown
  /**
   * A headers object of the app that shows the ids of an earlier request. A
   * handler can assign a copy of it, or build a `Response` from it.
   */
  leftover?: ResponseSet['headers']
  /** The one of the same Request that went on when a wrap started this one. */
  outer?: SharedRequest
  /** The instance that writes the line. */
  owner?: string
  readonly records: Record<string, InstanceRecord>
  /** One for each header name. */
  requestIds?: ChosenRequestId[]
  /** The pattern Elysia matched. */
  route?: string
  /** Of the instance whose hooks Elysia runs for that route, and not for all. */
  routeRecord?: InstanceRecord
  /** Known from the first hook on. */
  set?: ResponseSet
  readonly startedAt: bigint
  /** The last instance that saw it start through its wrap. */
  wrapper?: string
}

/** The dispatch of each Request, until it is over and the next one starts. */
const requests = new WeakMap<object, SharedRequest>()

/** By `set`, those that ran before the one in `requests` or overlap it. */
const others = new WeakMap<ResponseSet, SharedRequest>()

/** Those that a hook of an app once answered before any of ours ran. */
const endedEarly = new WeakSet<object>()

/**
 * A wrap runs before Elysia makes the `set`. The hooks of a dispatch that it
 * starts while another one of the same Request goes on find it by this scope.
 */
const overlaps = new AsyncLocalStorage<{
  request: object
  shared: SharedRequest
}>()

/**
 * Without `answer`, `inners`, `lastError` and `leftover`, which few requests
 * need. On Bun an object of 18 fields takes 160 bytes, and one with a single
 * field more 224.
 */
const createShared = (outer?: SharedRequest): SharedRequest => ({
  callerLogger: undefined,
  context: undefined,
  contextError: undefined,
  handlerRecord: undefined,
  instances: undefined,
  isDiscarded: false,
  isDynamic: false,
  isOver: false,
  isUpgraded: false,
  outer,
  owner: undefined,
  records: {},
  requestIds: undefined,
  route: undefined,
  routeRecord: undefined,
  set: undefined,
  startedAt: process.hrtime.bigint(),
  wrapper: undefined
})

const startLatest = (request: object): SharedRequest => {
  const last = requests.get(request)
  if (last?.set) {
    // For the hooks that run after its answer.
    others.set(last.set, last)
  } else if (last) {
    endedEarly.add(request)
  }
  const shared = createShared()
  requests.set(request, shared)
  return shared
}

const enclosing = (request: object): SharedRequest | undefined => {
  const scope = overlaps.getStore()
  return scope?.request === request ? scope.shared : requests.get(request)
}

/**
 * Whether code outside its async scope can still be in `inner`. A wrap runs all
 * of a dispatch in such a scope, and the hooks alone have none.
 */
const canBeIn = ({ isOver, wrapper }: SharedRequest): boolean =>
  !isOver && wrapper === undefined

/**
 * The dispatch of a Request that this code runs in, as far as one can tell. An
 * app can hand its Request to another one, and then the logger of either can
 * write for it at any time. So this is one of an app that has `instance`, if
 * there is any.
 */
const findCurrent = (
  request: object,
  instance: string
): SharedRequest | undefined => {
  const shared = enclosing(request)
  let one = shared
  while (one) {
    const isOwn = one.instances === undefined || instance in one.instances
    const inner = one.inners?.[instance]
    if (inner && (!isOwn || canBeIn(inner))) {
      return inner
    }
    if (isOwn) {
      return one
    }
    one = one.outer
  }
  return shared
}

/** The same, for a Request that may not have been handled yet. */
export const currentRequest = (
  request: object,
  instance: string
): SharedRequest => findCurrent(request, instance) ?? startLatest(request)

/**
 * For a Request that the server has upgraded to a WebSocket. When apps handed it
 * on to each other, the answer of each is that upgrade.
 */
export const markUpgraded = (request: object): void => {
  let one: SharedRequest | undefined =
    enclosing(request) ?? startLatest(request)
  for (const inner of Object.values(one.inners ?? {})) {
    inner.isUpgraded = true
  }
  while (one) {
    one.isUpgraded = true
    one = one.outer
  }
}

export type Visit = (
  request: Request,
  server: unknown,
  shared: SharedRequest
) => unknown

/** Runs `visit` with the dispatch that a wrap sees start. */
export const startRequest = (
  request: Request,
  server: unknown,
  visit: Visit
): unknown => {
  const last = requests.get(request)
  const outer = enclosing(request)
  if (outer === last) {
    if (!last || last.isOver) {
      return visit(request, server, startLatest(request))
    }
    if (!(last.wrapper || last.set)) {
      // The app logged for the Request before it handled it.
      return visit(request, server, last)
    }
  }
  const shared = createShared(outer)
  return overlaps.run({ request, shared }, visit, request, server, shared)
}

/** The dispatch that `set` belongs to, if a hook ran in it before. */
export const findRequest = (
  request: object,
  set: ResponseSet
): SharedRequest | undefined => {
  const last = requests.get(request)
  return last?.set === set ? last : others.get(set)
}

/** Whether it can be a dispatch of the app that has these instances. */
const isOfApp = (
  instances: object | undefined,
  { wrapper }: SharedRequest
): boolean =>
  wrapper === undefined || instances === undefined || wrapper in instances

/**
 * For an `onAfterResponse` hook whose `set` is new: whether an `onRequest` hook
 * of the app ended the dispatch before one of ours ran. Only a wrap saw it then.
 */
export const isWrapOnly = (
  request: object,
  instances: object | undefined
): boolean => {
  const shared = enclosing(request)
  return (
    shared?.wrapper !== undefined &&
    isOfApp(instances, shared) &&
    (!shared.set || endedEarly.has(request))
  )
}

/** Whether no hook has run in it yet, and it can be of the app. */
const isUnseen = (
  instances: object | undefined,
  shared: SharedRequest | undefined
): shared is SharedRequest =>
  shared !== undefined &&
  !(shared.set || shared.isOver) &&
  isOfApp(instances, shared)

/**
 * With the wrap of another plugin between theirs, two instances of an app have
 * each started a dispatch. This gives the inner one the records of the outer.
 */
const joinWraps = (
  shared: SharedRequest,
  instances: object | undefined
): void => {
  let { outer } = shared
  while (
    isUnseen(instances, outer) &&
    !shared.records[outer.wrapper as string]
  ) {
    for (const record of Object.values(outer.records)) {
      record.shared = shared
    }
    Object.assign(shared.records, outer.records)
    ;({ outer } = outer)
  }
}

/**
 * The dispatch that `set` belongs to, for the first hook in it. A wrap has
 * started it, unless Elysia dropped that or skips wraps. A hook that ran before
 * can have handed the Request to another app, which has other instances.
 */
export const openRequest = (
  request: object,
  set: ResponseSet,
  instances: object | undefined
): SharedRequest => {
  const last = requests.get(request)
  const current = enclosing(request)
  let shared = current
  let outer: SharedRequest | undefined
  if (isUnseen(instances, shared)) {
    joinWraps(shared, instances)
    ;({ outer } = shared)
  } else if (!current || (current === last && last.isOver)) {
    shared = startLatest(request)
  } else {
    outer = current
    shared = createShared()
  }
  if (outer) {
    outer.inners ??= {}
    for (const instance of Object.keys(instances ?? {})) {
      // An instance that both apps have finds this one by its async scope.
      if (!(shared.wrapper && outer.instances && instance in outer.instances)) {
        outer.inners[instance] = shared
      }
    }
  }
  shared.set = set
  if (shared !== requests.get(request)) {
    others.set(set, shared)
  }
  return shared
}
