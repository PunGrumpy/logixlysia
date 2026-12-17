// Vercel publishes the current request's context here; `@vercel/functions`
// reads its `waitUntil` the same way.
const VERCEL_REQUEST_CONTEXT = Symbol.for('@vercel/request-context')

const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null

/**
 * The platform's `waitUntil` for the request running now, or `undefined`.
 * Read on every call: the context belongs to one request.
 */
export const platformWaitUntil = ():
  | ((promise: Promise<void>) => void)
  | undefined => {
  try {
    const holder: unknown = Reflect.get(globalThis, VERCEL_REQUEST_CONTEXT)
    if (!isObject(holder)) {
      return
    }
    const get: unknown = Reflect.get(holder, 'get')
    if (typeof get !== 'function') {
      return
    }
    const context: unknown = Reflect.apply(get, holder, [])
    if (!isObject(context)) {
      return
    }
    const waitUntil: unknown = Reflect.get(context, 'waitUntil')
    if (typeof waitUntil !== 'function') {
      return
    }
    return promise => {
      Reflect.apply(waitUntil, context, [promise])
    }
  } catch {
    // A context that throws counts as no context.
  }
}
