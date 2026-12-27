// Vercel publishes the current request's context here; `@vercel/functions`
// reads its `waitUntil` the same way.
const VERCEL_REQUEST_CONTEXT = Symbol.for('@vercel/request-context')

interface ContextHolder {
  get?: () => { waitUntil?: (promise: Promise<void>) => void } | undefined
}

/**
 * The platform's `waitUntil` for the request running now, or `undefined`.
 * Read on every call: the context belongs to one request.
 */
export const platformWaitUntil = ():
  | ((promise: Promise<void>) => void)
  | undefined => {
  try {
    const holder: ContextHolder | undefined = Reflect.get(
      globalThis,
      VERCEL_REQUEST_CONTEXT
    )
    const context = holder?.get?.()
    const waitUntil = context?.waitUntil
    if (typeof waitUntil === 'function') {
      return promise => {
        waitUntil.call(context, promise)
      }
    }
  } catch {
    // A context that throws counts as no context.
  }
}
