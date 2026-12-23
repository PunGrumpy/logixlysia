import {
  CIRCULAR_TEXT,
  DEPTH_TEXT,
  readOrUnserializable,
  UNSERIALIZABLE_TEXT
} from './unserializable'

const MAX_DEPTH = 64
const UNSERIALIZABLE = `"${UNSERIALIZABLE_TEXT}"`

const MAX_LISTED_ERRORS = 10

/**
 * The `errors` of an AggregateError, or a placeholder when they cannot be
 * read. `undefined` for any other error: a validation library's error can have
 * an `errors` field of its own. The name covers a class from another realm.
 */
export const aggregatedErrors = (error: Error): unknown => {
  try {
    if (!(error instanceof AggregateError || error.name === 'AggregateError')) {
      return undefined
    }
  } catch {
    return undefined
  }
  return readOrUnserializable(() => {
    const { errors } = error as { errors?: unknown }
    return Array.isArray(errors) ? errors : undefined
  })
}

/**
 * How many more errors one line may list. Every AggregateError in it draws on
 * the same count, or each level of nesting would multiply the line.
 */
export interface ErrorBudget {
  left: number
}

export const errorBudget = (): ErrorBudget => ({ left: MAX_LISTED_ERRORS })

/**
 * The first of `errors`, as many as `budget` has left, and how many were left
 * out. Anything but an array is returned as it is.
 */
export const firstErrors = (errors: unknown, budget: ErrorBudget): unknown => {
  if (!Array.isArray(errors)) {
    return errors
  }
  const count = Math.min(errors.length, budget.left)
  budget.left -= count
  const listed = Array.from({ length: count }, (_, index) =>
    readOrUnserializable(() => errors[index])
  )
  return errors.length > count
    ? [...listed, `... and ${errors.length - count} more`]
    : listed
}

/**
 * What JSON would lose entirely: an Error's own fields are not enumerable,
 * and a Map or Set has no enumerable fields at all, so each would be `{}`.
 */
const toJsonShape = (value: object, budget: ErrorBudget): object => {
  if (value instanceof Error) {
    const shape: Record<string, unknown> = {
      // Not a spread, which lists the hidden fields too: see `canReadStack`.
      ...Object.fromEntries(
        Object.keys(value).map(key => [key, Reflect.get(value, key)])
      ),
      message: value.message,
      name: value.name
    }
    if (value.cause !== undefined) {
      shape.cause = value.cause
    }
    const errors = aggregatedErrors(value)
    if (errors !== undefined) {
      shape.errors = firstErrors(errors, budget)
    }
    return shape
  }
  if (value instanceof Map) {
    return Object.fromEntries(
      Array.from(value, ([key, entry]) => [String(key), entry])
    )
  }
  if (value instanceof Set) {
    return [...value]
  }
  return value
}

/**
 * Reads a child as `JSON.stringify` would, `toJSON` included, so a getter
 * or `toJSON` that throws replaces that child alone.
 */
const readChild = (holder: object, key: string): unknown => {
  try {
    const child: unknown = Reflect.get(holder, key)
    if (
      typeof child === 'object' &&
      child !== null &&
      typeof (child as { toJSON?: unknown }).toJSON === 'function'
    ) {
      const result: unknown = (
        child as { toJSON: (key: string) => unknown }
      ).toJSON(key)
      // JSON.stringify calls `toJSON` once per value; wrapped, the result's
      // own `toJSON` is not called again.
      return { toJSON: () => result }
    }
    return child
  } catch {
    return UNSERIALIZABLE_TEXT
  }
}

const readChildren = (shape: object): object => {
  if (Array.isArray(shape)) {
    return Array.from({ length: shape.length }, (_, index) =>
      readChild(shape, String(index))
    )
  }
  // fromEntries defines own properties, so an own `__proto__` key stays a key.
  return Object.fromEntries(
    Object.keys(shape).map(key => [key, readChild(shape, key)])
  )
}

interface OpenLevel {
  origin: unknown
  plain: unknown
}

/**
 * True when plain `JSON.stringify` writes `value` as the replacer below
 * would: no BigInt, Error, Map, Set, custom `toJSON`, cycle or deep nesting.
 */
const isPlainJson = (value: unknown, ancestors: object[]): boolean => {
  if (typeof value === 'bigint') {
    return false
  }
  if (typeof value !== 'object' || value === null || value instanceof Date) {
    return true
  }
  if (
    ancestors.length >= MAX_DEPTH - 1 ||
    ancestors.includes(value) ||
    value instanceof Error ||
    value instanceof Map ||
    value instanceof Set ||
    typeof (value as { toJSON?: unknown }).toJSON === 'function'
  ) {
    return false
  }
  ancestors.push(value)
  const children: unknown[] = Array.isArray(value)
    ? value
    : Object.values(value)
  for (const child of children) {
    if (!isPlainJson(child, ancestors)) {
      return false
    }
  }
  ancestors.pop()
  return true
}

const BOX_VALUE_OF: Record<string, (this: unknown) => unknown> = {
  '[object BigInt]': BigInt.prototype.valueOf,
  '[object Boolean]': Boolean.prototype.valueOf,
  '[object Number]': Number.prototype.valueOf,
  '[object String]': String.prototype.valueOf
}

/**
 * The primitive inside a String, Number, Boolean or BigInt box, or
 * `undefined` for any other object. JSON unwraps the first three only when
 * the replacer returns the box itself, so the copy would write them as `{}`,
 * and it throws on a BigInt box. Like JSON, a String or Number box is
 * converted through its own `toString` or `valueOf`; a conversion that
 * throws is left to the caller, since falling back would write the box's
 * characters one by one.
 */
export const unboxPrimitive = (value: object): unknown => {
  let primitive: unknown
  try {
    // Reading the tag runs a Symbol.toStringTag getter or a Proxy trap, and
    // valueOf throws for an object that only claims the tag: neither is a box.
    const valueOf = BOX_VALUE_OF[Object.prototype.toString.call(value)]
    if (valueOf === undefined) {
      return undefined
    }
    primitive = valueOf.call(value)
  } catch {
    return undefined
  }
  if (typeof primitive === 'string') {
    return String(value)
  }
  if (typeof primitive === 'number') {
    return Number(value)
  }
  return typeof primitive === 'bigint' ? primitive.toString() : primitive
}

/**
 * Throws when a getter or `toJSON` throws, unless `isolate` is set: then each
 * child is read into a copy on its own and only the one that failed is
 * replaced. The copy doubles the cost, so it runs only after a pass without
 * it threw.
 */
const stringifyWithReplacer = (value: unknown, isolate: boolean): string => {
  const levels: OpenLevel[] = []
  const seen = new Set<unknown>()
  const budget = errorBudget()
  return (
    JSON.stringify(
      value,
      // A `function`, not an arrow, so `this` is the object holding `current`.
      function replacer(
        this: unknown,
        _key: string,
        current: unknown
      ): unknown {
        if (typeof current === 'bigint') {
          return current.toString()
        }
        if (typeof current !== 'object' || current === null) {
          return current
        }
        while (levels.length > 0 && levels.at(-1)?.plain !== this) {
          seen.delete(levels.pop()?.origin)
        }
        if (seen.has(current)) {
          return CIRCULAR_TEXT
        }
        if (levels.length >= MAX_DEPTH) {
          return DEPTH_TEXT
        }
        let plain: object
        try {
          const primitive = unboxPrimitive(current)
          if (primitive !== undefined) {
            return primitive
          }
          plain = isolate
            ? readChildren(toJsonShape(current, budget))
            : toJsonShape(current, budget)
        } catch {
          return UNSERIALIZABLE_TEXT
        }
        levels.push({ origin: current, plain })
        seen.add(current)
        return plain
      }
    ) ?? ''
  )
}

/**
 * `JSON.stringify` for log output that never throws. A BigInt becomes its
 * decimal string and a reference back to one of the value's own ancestors
 * becomes "[Circular]". A value shared by two siblings is written twice, as
 * JSON would. A value nested deeper than 64 levels becomes "[Depth]".
 * An `Error` is written as its `name`, `message`, `cause` and own fields (no
 * stack), an `AggregateError` with its `errors` too, 10 at most over the
 * whole value, a `Map` as an object keyed by `String(key)`, and a `Set` as
 * an array. Anything else that fails, such as a throwing `toJSON` or getter,
 * becomes "[Unserializable]" in its own place; the rest of the value is
 * written. Returns '' when there is nothing to write
 * (`undefined`, a function, a symbol).
 */
export const stringifyForLog = (value: unknown): string => {
  // The replacer costs a call into JS per value, several times the plain
  // stringify, so it runs only for values that need it.
  try {
    if (isPlainJson(value, [])) {
      return JSON.stringify(value) ?? ''
    }
  } catch {
    // A getter or `toJSON` threw. The passes below replace only that value.
  }
  try {
    return stringifyWithReplacer(value, false)
  } catch {
    // Something inside threw; find it and replace only that.
  }
  try {
    return stringifyWithReplacer(value, true)
  } catch {
    return UNSERIALIZABLE
  }
}
