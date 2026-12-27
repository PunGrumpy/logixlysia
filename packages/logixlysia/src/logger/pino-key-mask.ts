import { isRecord } from '../utils/is-record'
import { isSensitiveKey, REDACTED_TEXT, redactString } from '../utils/redact'

/** The copy of one plain object, before the fields JSON prints are set. */
interface Draft {
  copy: object
  /** Enumerable string keys, or an array's elements. */
  printed: [key: string, field: PropertyDescriptor][]
}

// Reads property descriptors, so that no getter runs. `undefined` means the
// value is not plain data: it has another prototype, an accessor property, or
// a `toJSON` that decides what is printed.
const draftOf = (value: object): Draft | undefined => {
  try {
    const isArray = Array.isArray(value)
    const prototype: object | null = Object.getPrototypeOf(value)
    const isPlain = isArray
      ? prototype === Array.prototype
      : prototype === Object.prototype || prototype === null
    if (!isPlain) {
      return
    }
    const copy: object = isArray ? [] : Object.create(prototype)
    const printed: Draft['printed'] = []
    // An array lists its elements first, then `length`, then anything else.
    let isElement = isArray
    for (const key of Reflect.ownKeys(value)) {
      const field = Object.getOwnPropertyDescriptor(value, key)
      if (field === undefined) {
        continue
      }
      if (
        !('value' in field) ||
        (key === 'toJSON' && typeof field.value === 'function')
      ) {
        return
      }
      isElement &&= key !== 'length'
      if (typeof key === 'string' && (isArray ? isElement : field.enumerable)) {
        printed.push([key, field])
      } else {
        Object.defineProperty(copy, key, field)
      }
    }
    return { copy, printed }
  } catch {
    // A Proxy can refuse to be inspected.
  }
}

const isUrl = (value: object): value is URL => {
  try {
    return value instanceof URL
  } catch {
    // A Proxy can refuse to be inspected.
    return false
  }
}

/**
 * Stands for a URL in a masked copy. pino's redaction copies the objects on
 * its paths onto their prototype, and a URL's `password` getter throws on a
 * copy. No path reaches into the text either, so it is masked here. JSON
 * calls `toJSON` as it would the URL's own, which an app can replace.
 */
const printedUrl = (
  url: URL,
  extraKeys: readonly string[] | undefined
): object => ({
  toJSON: (key: string): unknown => {
    const text: unknown = (url.toJSON as (key: string) => unknown)(key)
    return typeof text === 'string'
      ? redactString(text, undefined, extraKeys)
      : text
  }
})

// A draft for the logged object and for every plain object under it, whose
// fields already hold what is printed. `undefined` when nothing is masked.
const maskedDrafts = (
  logged: object,
  top: Draft,
  extraKeys: readonly string[] | undefined,
  isSerialized: (key: string) => boolean
): Draft[] | undefined => {
  const drafts = [top]
  // One copy per object, so a cycle or a value shared by many parents costs
  // no more than the number of objects.
  const copies = new Map<object, object>()
  // Seen from inside itself the logged object is not at the top level, where
  // no serializer runs, so it then gets a second copy with nothing skipped.
  if (!top.printed.some(([key]) => isSerialized(key))) {
    copies.set(logged, top.copy)
  }

  let isMasked = false
  for (const draft of drafts) {
    const isArray = Array.isArray(draft.copy)
    for (const [key, field] of draft.printed) {
      const value: unknown = field.value
      if (value === undefined || (draft === top && isSerialized(key))) {
        continue
      }
      if (!isArray && isSensitiveKey(key, extraKeys)) {
        field.value = REDACTED_TEXT
        isMasked = true
        continue
      }
      if (typeof value !== 'object' || value === null) {
        continue
      }
      if (!copies.has(value)) {
        const nested = draftOf(value)
        if (nested) {
          drafts.push(nested)
          copies.set(value, nested.copy)
        } else if (isUrl(value)) {
          copies.set(value, printedUrl(value, extraKeys))
          isMasked = true
        } else {
          copies.set(value, value)
        }
      }
      field.value = copies.get(value)
    }
  }
  return isMasked ? drafts : undefined
}

/**
 * The object a `store.pino` call was given, with every sensitive key in its
 * plain data masked and every URL as masked text. The same object is returned
 * when there is nothing to change or when it is not plain data. `isSerialized`
 * names the top-level keys pino hands to a serializer, which is owed the value
 * as it was logged.
 */
export const maskPinoKeys = (
  logged: unknown,
  extraKeys: readonly string[] | undefined,
  isSerialized: (key: string) => boolean
): unknown => {
  if (!isRecord(logged)) {
    return logged
  }
  const top = draftOf(logged)
  const drafts = top && maskedDrafts(logged, top, extraKeys, isSerialized)
  if (!drafts) {
    return logged
  }
  for (const { copy, printed } of drafts) {
    for (const [key, field] of printed) {
      Object.defineProperty(copy, key, field)
    }
  }
  return top.copy
}
