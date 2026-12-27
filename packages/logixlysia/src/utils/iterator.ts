import { isThenable } from './hook'

type Call = (...args: unknown[]) => unknown

const METHODS = ['next', 'return', 'throw'] as const

/** Replaces each method an iterator has by what `around` makes of it. */
export const replaceMethods = (
  iterator: object,
  around: (call: Call, method: (typeof METHODS)[number]) => Call
): void => {
  for (const method of METHODS) {
    const original: unknown = Reflect.get(iterator, method)
    if (typeof original === 'function') {
      Reflect.defineProperty(iterator, method, {
        configurable: true,
        value: around(original.bind(iterator), method),
        writable: true
      })
    }
  }
}

/** Boxed, so that a source which throws `undefined` still counts as failed. */
export interface IterationFailure {
  error: unknown
}

interface IterationWatcher {
  /** Called once: the source ended, failed or was told to stop. */
  onEnd: (failure?: IterationFailure) => void
  onValue?: (value: unknown) => void
  /** Makes each call to the source. */
  run?: <T>(call: () => T) => T
}

/**
 * Watches an iterator through methods of its own that pass every call straight
 * on. A generator around it would keep a consumer's `return()` waiting for the
 * value the source waits for, and so never release a source that stays quiet.
 */
export const watchIterator = (
  iterator: object,
  { onEnd, onValue, run = call => call() }: IterationWatcher
): void => {
  let ended = false
  const end = (failure?: IterationFailure): void => {
    if (!ended) {
      ended = true
      onEnd(failure)
    }
  }
  const fail = (error: unknown): never => {
    end({ error })
    throw error
  }
  replaceMethods(iterator, (call, method) => {
    const seen = (result: unknown): unknown => {
      // Elysia stops at a `null`, which a database cursor gives at its end.
      const { done, value } = (result ?? { done: true }) as Partial<
        IteratorResult<unknown>
      >
      if (done || method === 'return') {
        end()
      } else {
        onValue?.(value)
      }
      return result
    }
    const seenLater = async (pending: PromiseLike<unknown>) => {
      try {
        return seen(await pending)
      } catch (error) {
        return fail(error)
      }
    }
    return (...args) => {
      let result: unknown
      try {
        result = run(() => call(...args))
      } catch (error) {
        return fail(error)
      }
      return isThenable(result) ? seenLater(result) : seen(result)
    }
  })
}
