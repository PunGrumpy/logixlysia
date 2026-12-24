/**
 * Resolves once `promise` settles, whether it resolved or rejected. A failure
 * goes to `report`; leave that out for work whose starter already reports it.
 */
export const settle = async (
  promise?: PromiseLike<unknown>,
  report?: (error: unknown) => void
): Promise<void> => {
  try {
    await promise
  } catch (error) {
    report?.(error)
  }
}
