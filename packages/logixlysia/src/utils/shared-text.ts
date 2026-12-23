import type { Transport } from '../interfaces'

type Meta = Record<string, unknown>
type Log = Transport['log']

/** The record being handed to the transports, and its text once one is written. */
let current: Meta | undefined
let written: string | undefined

const readers = new WeakSet<Log>()

/** Marks a `log` that never changes `meta` nor hands it to user code. */
export const onlyReads = <T extends Log>(log: T): T => {
  readers.add(log)
  return log
}

export const stopSharing = (): void => {
  current = undefined
  written = undefined
}

/**
 * Lets a run of our own transports write `meta` as text once between them. Any
 * other transport may edit `meta`, or pass it on edited, so it ends the run.
 */
export const shareText = (transport: Transport, meta: Meta): void => {
  if (!readers.has(transport.log)) {
    stopSharing()
  } else if (current !== meta) {
    current = meta
    written = undefined
  }
}

/** The text of `meta`, written by `write` unless this run has it already. */
export const writeOnce = (
  meta: Meta,
  write: (meta: Meta) => string
): string => {
  if (current === meta && written !== undefined) {
    return written
  }
  const text = write(meta)
  // Writing runs the caller's getters, which can log another record.
  if (current === meta) {
    written = text
  }
  return text
}
