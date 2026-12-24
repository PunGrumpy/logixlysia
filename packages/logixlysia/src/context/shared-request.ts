import type { RequestScopedLogger } from '../interfaces'

/** What one plugin instance keeps for a request. */
export interface InstanceRecord {
  readonly shared: SharedRequest
}

/**
 * What every plugin instance shares about a request, for one dispatch: a
 * Request that is handled again starts anew. Elysia often keeps the `onRequest`
 * and the `wrap` of one instance alone (both dedupe by plugin name), so another
 * instance never sees its requests start. It opens its request scope from its
 * derive, closes it from its own route hooks, and times it from the start the
 * first instance saw.
 */
export interface SharedRequest {
  /**
   * The logger current when the hook path entered the request's scope, `null`
   * for none, given back when it leaves: `enterWith` runs in the caller's async
   * context, which for `app.handle()` from another handler is that handler's.
   * Set by the first instance, so all of them give back the same one. Held
   * weakly, because in a loop of such calls it is that of the request before,
   * which has one of its own.
   */
  callerLogger?: WeakRef<RequestScopedLogger> | null
  isUpgraded: boolean
  /** The latest of each instance. One can still be of the dispatch before. */
  readonly records: Record<string, InstanceRecord | undefined>
  /** What the handler returned, which a wrap cannot read off the response. */
  returned?: unknown
  /** It is a `Response` with a stored body, sent as a stream of events. */
  returnedStored?: boolean
  /** The pattern Elysia matched. */
  route?: string
  readonly startedAt: bigint
  /** How many instances saw it start through their wrap. */
  wraps: number
}

const requests = new WeakMap<object, SharedRequest>()

export const sharedRequest = (request: object): SharedRequest | undefined =>
  requests.get(request)

export const startRequest = (
  request: object,
  records: SharedRequest['records'] = {}
): SharedRequest => {
  const shared: SharedRequest = {
    callerLogger: undefined,
    isUpgraded: false,
    records,
    returned: undefined,
    returnedStored: undefined,
    route: undefined,
    startedAt: process.hrtime.bigint(),
    wraps: 0
  }
  requests.set(request, shared)
  return shared
}
