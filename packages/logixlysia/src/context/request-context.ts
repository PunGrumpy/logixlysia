import { copyPlain } from '../utils/copy-plain'
import { isRecord } from '../utils/is-record'
import { copyFields } from '../utils/stack'
import { UNSERIALIZABLE_TEXT } from '../utils/unserializable'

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

const isPlainObject = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Not `readOrUnserializable`: this runs for every field of every merge, and a
// closure for each one shows in the benchmark.
const readField = (source: Record<string, unknown>, field: string): unknown => {
  try {
    return source[field]
  } catch {
    return UNSERIALIZABLE_TEXT
  }
}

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

// defineProperty, not assignment: a `__proto__` key must become an own property.
const defineField = (
  target: Record<string, unknown>,
  field: string,
  value: unknown
): void => {
  Object.defineProperty(target, field, {
    configurable: true,
    enumerable: true,
    value,
    writable: true
  })
}

/**
 * Plain objects on both sides merge into a fresh object, up to {@link MAX_MERGE_DEPTH}
 * levels deep; anything else replaces. Neither input is mutated, so the live bag is never
 * edited in place.
 */
const mergeValue = (
  previous: unknown,
  next: unknown,
  depth: number
): unknown => {
  if (depth >= MAX_MERGE_DEPTH) {
    return next
  }
  const previousFields = keysIf(isPlainObject, previous)
  // Most fields are new, so `next` is listed only when there is a merge.
  const nextFields = previousFields && keysIf(isPlainObject, next)
  if (!(previousFields && nextFields)) {
    return next
  }
  const merged: Record<string, unknown> = {}
  mergeFields(merged, previous, previousFields, depth + 1)
  mergeFields(merged, next, nextFields, depth + 1)
  return merged
}

const mergeFields = (
  target: Record<string, unknown>,
  source: unknown,
  fields: string[],
  depth: number,
  pins?: Set<string>
): void => {
  for (const field of fields) {
    if (pins?.has(field)) {
      continue
    }
    const previous = Object.hasOwn(target, field) ? target[field] : undefined
    const next = readField(source as Record<string, unknown>, field)
    defineField(target, field, mergeValue(previous, next, depth))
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
  return typeof raw === 'object' && raw !== null ? raw : key
}

interface Entry {
  bag: Record<string, unknown>
  pins?: Set<string>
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

  return {
    clearContext(key) {
      entries.delete(dispatchKey(key))
    },
    dispatchKey,
    getContext(key) {
      return { ...entries.get(dispatchKey(key))?.bag }
    },
    mergeContext(key, partial) {
      // Typed as a record, but callers pass runtime data such as a parsed body.
      const fields = keysIf(isRecord, partial)
      if (!fields?.length) {
        return
      }
      const { bag, pins } = entryOf(key)
      mergeFields(bag, partial, fields, 0, pins)
    },
    peekContext(key) {
      return entries.get(dispatchKey(key))?.bag ?? EMPTY_CONTEXT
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
