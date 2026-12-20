import { readOrUnserializable } from './unserializable'

const MAX_COPY_DEPTH = 64

const isPlainDate = (value: object): value is Date =>
  Object.getPrototypeOf(value) === Date.prototype &&
  Reflect.ownKeys(value).length === 0

const copyValue = (
  value: unknown,
  copies: Map<object, unknown>,
  depth: number
): unknown => {
  if (typeof value !== 'object' || value === null || depth >= MAX_COPY_DEPTH) {
    return value
  }
  const known = copies.get(value)
  if (known !== undefined) {
    return known
  }
  const copyField = (field: number | string): unknown =>
    readOrUnserializable(() =>
      copyValue((value as Record<string, unknown>)[field], copies, depth + 1)
    )
  if (Array.isArray(value)) {
    const items: unknown[] = []
    copies.set(value, items)
    for (let index = 0; index < value.length; index += 1) {
      items.push(copyField(index))
    }
    return items
  }
  if (isPlainDate(value)) {
    const date = new Date(Date.prototype.getTime.call(value))
    copies.set(value, date)
    return date
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    return value
  }
  const fields: Record<string, unknown> =
    prototype === null ? Object.create(null) : {}
  copies.set(value, fields)
  for (const field of Object.keys(value)) {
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
 * Copies plain objects, arrays and dates, keeping shared and circular
 * references shared. Anything else (an Error, a class instance, a function)
 * is kept as it is, so the formatters still see its type. A value that cannot
 * be read becomes a placeholder in its own place.
 */
export const copyPlain = (value: unknown): unknown =>
  readOrUnserializable(() => copyValue(value, new Map(), 0))
