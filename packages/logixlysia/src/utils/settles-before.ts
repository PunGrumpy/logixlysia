/**
 * Waits for `work` until `signal` aborts, and tells whether `work` settled
 * first. A rejection of `work` before the abort passes through.
 */
export const settlesBefore = async (
  work: Promise<unknown>,
  signal: AbortSignal | undefined
): Promise<boolean> => {
  if (!signal) {
    await work
    return true
  }
  if (signal.aborted) {
    return false
  }
  const { promise: aborted, resolve }: PromiseWithResolvers<boolean> =
    Promise.withResolvers()
  const stop = (): void => resolve(false)
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([work.then(() => true), aborted])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
