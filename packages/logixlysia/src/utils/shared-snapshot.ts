type Meta = Record<string, unknown>

let current: { copy?: Meta; meta: Meta } | undefined

/**
 * Runs `handOut`, which gives one record to every transport. Until it
 * returns, `snapshotOnce` copies `meta` a single time.
 */
export const shareSnapshot = (meta: Meta, handOut: () => void): void => {
  // A transport that logs from inside `log()` hands out another record.
  const outer = current
  current = { meta }
  try {
    handOut()
  } finally {
    current = outer
  }
}

/** For a caller that never changes the copy, since others may hold it too. */
export const snapshotOnce = (meta: Meta, copy: (meta: Meta) => Meta): Meta => {
  if (current?.meta !== meta) {
    return copy(meta)
  }
  current.copy ??= copy(meta)
  return current.copy
}
