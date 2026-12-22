import type { Transport } from '../interfaces'

type Meta = Record<string, unknown>
type Log = Transport['log']

/** The record being handed to the transports, and its copy once one is made. */
let current: Meta | undefined
let copied: Meta | undefined

const readers = new WeakSet<Log>()

/** Marks a `log` that never changes `meta` nor hands it to user code. */
export const onlyReads = <T extends Log>(log: T): T => {
  readers.add(log)
  return log
}

export const stopSharing = (): void => {
  current = undefined
  copied = undefined
}

/**
 * Lets a run of built-in transports take one copy of `meta` between them. Any
 * other transport may edit `meta`, or pass it on edited, so it ends the run.
 */
export const shareCopy = (transport: Transport, meta: Meta): void => {
  if (!readers.has(transport.log)) {
    stopSharing()
  } else if (current !== meta) {
    current = meta
    copied = undefined
  }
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
