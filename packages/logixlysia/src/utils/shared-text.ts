import type { Transport } from '../interfaces'

type Meta = Record<string, unknown>
type Log = Transport['log']

/** A record as text: nobody can change it, so all transports hold the same one. */
export interface RecordText {
  readonly message: string
  /** The fields of its meta as JSON, which takes half the memory of objects. */
  readonly meta: string
}

/** The record being handed to the transports, and its text once one is written. */
let current: Meta | undefined
let written: RecordText | undefined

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
  const next = readers.has(transport.log) ? meta : undefined
  if (current !== next) {
    current = next
    written = undefined
  }
}

/** The text of `record`, made by `write` unless this run has it already. */
export const writeOnce = <T extends { meta: Meta }>(
  record: T,
  write: (record: T) => RecordText
): RecordText => {
  const { meta } = record
  if (current === meta && written !== undefined) {
    return written
  }
  const text = write(record)
  // Writing runs the caller's getters, which can log another record.
  if (current === meta) {
    written = text
  }
  return text
}
