export const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { then?: unknown }).then === 'function'

const watch = async (
  thenable: PromiseLike<unknown>,
  report?: (error: unknown) => void
): Promise<void> => {
  try {
    await thenable
  } catch (error) {
    report?.(error)
  }
}

/**
 * Handles the rejection of what a user's hook returned. The types ask for a
 * plain value, but an `async` hook fits them, and on Node a rejection nobody
 * handles ends the process.
 */
export const catchRejection = (
  result: unknown,
  report?: (error: unknown) => void
): void => {
  if (isThenable(result)) {
    watch(result, report)
  }
}

/** Runs a hook whose own failure, thrown or rejected, has nowhere to go. */
export const runHook = (call: () => unknown): void => {
  try {
    catchRejection(call())
  } catch {
    // Swallowed: a hook must not take the log pipeline with it.
  }
}
