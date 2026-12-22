type Meta = Record<string, unknown>

/** The record being handed to the transports, and its copy once one is made. */
let current: Meta | undefined
let copied: Meta | undefined

/**
 * Until `stopSharing`, `snapshotOnce` copies `meta` a single time. A
 * transport that logs from inside `log()` ends the sharing early, which costs
 * the transports after it a copy each and nothing else.
 */
export const startSharing = (meta: Meta): void => {
  current = meta
  copied = undefined
}

export const stopSharing = (): void => {
  current = undefined
  copied = undefined
}

/** For a caller that never changes the copy, since others may hold it too. */
export const snapshotOnce = (meta: Meta, copy: (meta: Meta) => Meta): Meta => {
  if (current !== meta) {
    return copy(meta)
  }
  if (copied) {
    return copied
  }
  const made = copy(meta)
  // The copy runs the caller's getters, which can log another record.
  if (current === meta) {
    copied = made
  }
  return made
}
