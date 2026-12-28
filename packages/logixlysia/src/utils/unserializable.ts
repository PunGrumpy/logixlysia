export const CIRCULAR_TEXT = '[Circular]'
export const DEPTH_TEXT = '[Depth]'
/** An object that is written in full earlier in a long line. */
export const REPEATED_TEXT = '[Repeated]'
export const UNSERIALIZABLE_TEXT = '[Unserializable]'

/** What `read` returns, or a placeholder when a getter or a revoked Proxy throws. */
export const readOrUnserializable = (read: () => unknown): unknown => {
  try {
    return read()
  } catch {
    return UNSERIALIZABLE_TEXT
  }
}

/** `value[key]`, or `unread` when that throws. Lines read every field this way, so it takes no closure. */
export const readKey = (
  value: object,
  key: PropertyKey,
  unread: unknown = UNSERIALIZABLE_TEXT
): unknown => {
  try {
    return (value as Record<PropertyKey, unknown>)[key]
  } catch {
    return unread
  }
}

/** The enumerable fields of `value`, each read on its own. */
export const readFields = (value: object): Record<string, unknown> =>
  Object.fromEntries(Object.keys(value).map(key => [key, readKey(value, key)]))
