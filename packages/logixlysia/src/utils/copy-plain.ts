import {
  DEPTH_TEXT,
  readOrUnserializable,
  UNSERIALIZABLE_TEXT
} from './unserializable'

/** A sink prints 64 levels, and starts to count at a field of the context. */
const MAX_COPY_DEPTH = 72

/** A built-in with nothing of its own, such as a `toJSON`, that a copy would lose. */
const isBare = (value: object, prototype: object): boolean =>
  Object.getPrototypeOf(value) === prototype &&
  Reflect.ownKeys(value).length === 0

/** A copy takes only the items of an array and the enumerable fields of an object. */
const losesToJson = (value: object): boolean =>
  typeof (value as { toJSON?: unknown }).toJSON === 'function' &&
  (Array.isArray(value) || !Object.keys(value).includes('toJSON'))

// Each branch lists its members before it caches the copy: a value that cannot
// be listed must fail again where it is referenced next, not turn up empty.
const copyValue = (
  value: unknown,
  copies: Map<object, unknown>,
  depth: number
): unknown => {
  if (typeof value !== 'object' || value === null) {
    return value
  }
  if (depth >= MAX_COPY_DEPTH) {
    return DEPTH_TEXT
  }
  const known = copies.get(value)
  if (known !== undefined) {
    return known
  }
  const copyItem = (read: () => unknown): unknown =>
    readOrUnserializable(() => copyValue(read(), copies, depth + 1))
  const copyField = (field: number | string): unknown =>
    copyItem(() => (value as Record<string, unknown>)[field])
  if (Array.isArray(value) && !losesToJson(value)) {
    const items: unknown[] = []
    const { length } = value
    copies.set(value, items)
    for (let index = 0; index < length; index += 1) {
      items.push(copyField(index))
    }
    return items
  }
  if (isBare(value, Date.prototype)) {
    const date = new Date(Date.prototype.getTime.call(value))
    copies.set(value, date)
    return date
  }
  if (isBare(value, Map.prototype)) {
    const map = new Map<unknown, unknown>()
    const entries = [...(value as Map<unknown, unknown>)]
    copies.set(value, map)
    for (const [key, item] of entries) {
      map.set(
        copyItem(() => key),
        copyItem(() => item)
      )
    }
    return map
  }
  if (isBare(value, Set.prototype)) {
    const set = new Set<unknown>()
    const members = [...(value as Set<unknown>)]
    copies.set(value, set)
    for (const item of members) {
      const copy = copyItem(() => item)
      // Boxed, since a set holds equal strings once and JSON unwraps the box.
      set.add(copy === UNSERIALIZABLE_TEXT ? new Object(copy) : copy)
    }
    return set
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    losesToJson(value)
  ) {
    return value
  }
  const fields: Record<string, unknown> =
    prototype === null ? Object.create(null) : {}
  const names = Object.keys(value)
  copies.set(value, fields)
  for (const field of names) {
    // defineProperty, not assignment: a `__proto__` key must become an own
    // property.
    Object.defineProperty(fields, field, {
      configurable: true,
      enumerable: true,
      value: copyField(field),
      writable: true
    })
  }
  return fields
}

/**
 * Copies plain objects, arrays, dates, maps and sets, keeping shared and circular
 * references shared. Anything else (an Error, a class instance, a function)
 * is kept as it is, so the formatters still see its type, and so is a value
 * whose `toJSON` a copy would lose. A value that cannot be read becomes a
 * placeholder in its own place.
 */
export const copyPlain = (value: unknown): unknown =>
  readOrUnserializable(() => copyValue(value, new Map(), 0))
