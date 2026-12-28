import { copyPlain } from '../utils/copy-plain'
import { defineField } from '../utils/define-field'
import { isObject, isPlainObject, isRecord } from '../utils/is-record'
import { copyFields } from '../utils/stack'
import { readKey } from '../utils/unserializable'

export type ContextKey = Request | object

export interface RequestContextStore {
  clearContext: (key: ContextKey) => void
  /** The current dispatch for a Request that can be handled more than once. */
  dispatchKey?: (key: ContextKey) => object
  getContext: (key: ContextKey) => Readonly<Record<string, unknown>>
  mergeContext: (key: ContextKey, partial: Record<string, unknown>) => void
  /**
   * Non-cloning read of the live context bag. Returns the SAME object stored internally (or a
   * shared frozen empty object) — never hand this to user-facing code, which may retain or
   * mutate it. Only internal, read-only call sites (that immediately spread the result into a
   * new object) may use this; everything else must use {@link RequestContextStore.getContext}.
   */
  peekContext: (key: ContextKey) => Readonly<Record<string, unknown>>
}

/** A store whose owner can also pin fields. Only the plugin pins. */
export interface PinnableContextStore extends RequestContextStore {
  /**
   * Sets fields that later merges for this key cannot change. For values the
   * library owns, such as the request id.
   */
  pinContext: (key: ContextKey, fields: Record<string, unknown>) => void
}

const MAX_MERGE_DEPTH = 8

/** The keys of `value` if `accepts` takes it and it can be read. A revoked Proxy cannot. */
const keysIf = (
  accepts: (value: unknown) => boolean,
  value: unknown
): string[] | undefined => {
  try {
    return accepts(value) ? Object.keys(value as object) : undefined
  } catch {
    return undefined
  }
}

interface Entry {
  bag: Record<string, unknown>
  /** The nested objects made here, which nobody has read since. */
  own?: WeakSet<object>
  pins?: Set<string>
}

/**
 * Plain objects on both sides merge into a fresh object, up to {@link MAX_MERGE_DEPTH}
 * levels deep; anything else replaces. Neither input is mutated, but a `previous` that
 * the entry owns takes the fields of `next` itself. A loop that adds to one object
 * would otherwise copy all of it each time.
 */
const mergeValue = (
  previous: unknown,
  next: unknown,
  depth: number,
  entry?: Entry
): unknown => {
  if (depth >= MAX_MERGE_DEPTH) {
    return next
  }
  if (entry?.own?.has(previous as object)) {
    const fields = keysIf(isPlainObject, next)
    if (!fields) {
      return next
    }
    const own = previous as Record<string, unknown>
    mergeFields(own, next, fields, depth + 1, entry)
    return own
  }
  const previousFields = keysIf(isPlainObject, previous)
  // Most fields are new, so `next` is listed only when there is a merge.
  const nextFields = previousFields && keysIf(isPlainObject, next)
  if (!(previousFields && nextFields)) {
    return next
  }
  const merged: Record<string, unknown> = {}
  mergeFields(merged, previous, previousFields, depth + 1, entry)
  mergeFields(merged, next, nextFields, depth + 1, entry)
  if (entry) {
    entry.own ??= new WeakSet()
    entry.own.add(merged)
  }
  return merged
}

const mergeFields = (
  target: Record<string, unknown>,
  source: unknown,
  fields: string[],
  depth: number,
  entry?: Entry,
  pins?: Set<string>
): void => {
  for (const field of fields) {
    if (pins?.has(field)) {
      continue
    }
    const previous = Object.hasOwn(target, field) ? target[field] : undefined
    const next = readKey(source as object, field)
    defineField(target, field, mergeValue(previous, next, depth, entry))
  }
}

const EMPTY_CONTEXT: Readonly<Record<string, unknown>> = Object.freeze({})

/**
 * Elysia hands WebSocket hooks a fresh wrapper object per event; only its
 * `raw` socket is the same across a connection's lifetime, so key by that.
 * A `Request` has no `raw`, so HTTP keys are unchanged.
 */
export const keyOf = (key: ContextKey): ContextKey => {
  const raw = 'raw' in key ? key.raw : undefined
  return isObject(raw) ? raw : key
}

export const createRequestContextStore = (
  dispatchKey: (key: ContextKey) => object = keyOf
): PinnableContextStore => {
  const entries = new WeakMap<ContextKey, Entry>()

  const entryOf = (key: ContextKey): Entry => {
    const entryKey = dispatchKey(key)
    let entry = entries.get(entryKey)
    if (!entry) {
      entry = { bag: {} }
      entries.set(entryKey, entry)
    }
    return entry
  }

  /** For a reader, who may keep what is in it. */
  const readBag = (key: ContextKey): Entry['bag'] | undefined => {
    const entry = entries.get(dispatchKey(key))
    if (entry) {
      entry.own = undefined
    }
    return entry?.bag
  }

  return {
    clearContext(key) {
      entries.delete(dispatchKey(key))
    },
    dispatchKey,
    getContext(key) {
      return { ...readBag(key) }
    },
    mergeContext(key, partial) {
      // Typed as a record, but callers pass runtime data such as a parsed body.
      const fields = keysIf(isRecord, partial)
      if (!fields?.length) {
        return
      }
      const entry = entryOf(key)
      mergeFields(entry.bag, partial, fields, 0, entry, entry.pins)
    },
    peekContext(key) {
      return readBag(key) ?? EMPTY_CONTEXT
    },
    pinContext(key, fields) {
      const entry = entryOf(key)
      entry.pins ??= new Set()
      for (const field of Object.keys(fields)) {
        defineField(entry.bag, field, fields[field])
        entry.pins.add(field)
      }
    }
  }
}

export const mergeLogDataContext = (
  data: Record<string, unknown>,
  accumulated: Readonly<Record<string, unknown>>
): Record<string, unknown> => {
  const { context } = data
  if (isRecord(context) && Object.keys(context).length > 0) {
    const fields = isPlainObject(context) ? context : copyFields(context)
    const merged = mergeValue(accumulated, fields, 0)
    return { ...data, context: merged }
  }
  return Object.keys(accumulated).length > 0
    ? { ...data, context: { ...accumulated } }
    : data
}

/**
 * The record as it stands now, for a line written later: the data merged with
 * the request's context, copied so that neither a later `mergeContext` nor the
 * caller editing an object it passed can change what the line shows.
 */
export const captureLogData = (
  data: Record<string, unknown>,
  accumulated: Readonly<Record<string, unknown>>
): Record<string, unknown> =>
  copyPlain(mergeLogDataContext(data, accumulated)) as Record<string, unknown>
