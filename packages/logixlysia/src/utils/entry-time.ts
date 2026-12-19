/**
 * Read the Date's own value across realms, ignoring getTime overrides and
 * later changes to the caller's Date. A bad time could fail a whole batch.
 */
export const entryTime = (time: unknown): Date => {
  if (time === undefined || time === null) {
    return new Date()
  }
  try {
    const ms = Date.prototype.getTime.call(time)
    if (Number.isFinite(ms)) {
      return new Date(ms)
    }
  } catch {
    // Not a Date: fall through to now.
  }
  return new Date()
}
