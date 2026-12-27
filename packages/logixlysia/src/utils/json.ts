import {
  CIRCULAR_TEXT,
  DEPTH_TEXT,
  readFields,
  readKey,
  UNSERIALIZABLE_TEXT
} from './unserializable'

const MAX_DEPTH = 64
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
  try {
    const { errors } = error as { errors?: unknown }
    return Array.isArray(errors) ? errors : undefined
  } catch {
    return UNSERIALIZABLE_TEXT
  }
}

/**
 * How many more errors one line may list. Every AggregateError in it draws on
 * the same count, or each level of nesting would multiply the line.
 */
export interface ItemBudget {
  left: number
}

export const errorBudget = (): ItemBudget => ({ left: MAX_LISTED_ERRORS })

/**
 * The first of `items`, as many as `budget` has left, and how many were left
 * out. Anything but an array is returned as it is.
 */
export const firstItems = (items: unknown, budget: ItemBudget): unknown => {
  if (!Array.isArray(items)) {
    return items
  }
  const count = Math.min(items.length, budget.left)
  budget.left -= count
  const listed = Array.from({ length: count }, (_, index) =>
    readKey(items, index)
  )
  return items.length > count
    ? [...listed, `... and ${items.length - count} more`]
    : listed
}

/**
 * What JSON would lose entirely: an Error's own fields are not enumerable,
 * and a Map or Set has no enumerable fields at all, so each would be `{}`.
 */
const toJsonShape = (value: object, budget: ItemBudget): object => {
  if (value instanceof Error) {
    const shape: Record<string, unknown> = {
      ...readFields(value),
      message: readKey(value, 'message'),
      name: readKey(value, 'name')
    }
    const cause = readKey(value, 'cause')
    if (cause !== undefined) {
      shape.cause = cause
    }
    const errors = aggregatedErrors(value)
    if (errors !== undefined) {
      shape.errors = firstItems(errors, budget)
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

/**
 * True when plain `JSON.stringify` writes `value` as the replacer below
 * would: no BigInt, Error, Map, Set, custom `toJSON`, cycle or deep nesting.
 */
const isPlainJson = (value: unknown, ancestors: object[]): boolean => {
  if (typeof value !== 'object' || value === null || value instanceof Date) {
    return typeof value !== 'bigint'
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
    const tag = Object.prototype.toString.call(value)
    primitive = BOX_VALUE_OF[tag]?.call(value)
  } catch {
    return undefined
  }
  if (typeof primitive === 'string') {
    return String(value)
  }
  return typeof primitive === 'number' ? Number(value) : primitive
}

/**
 * Throws when a getter or `toJSON` throws, unless `isolate` is set: then each
 * child is read into a copy on its own and only the one that failed is
 * replaced. The copy doubles the cost, so it runs only after a pass without
 * it threw.
 */
const stringifyWithReplacer = (value: unknown, isolate: boolean): string => {
  /** The objects around the one at hand, each with what is written for it. */
  const levels: { origin: object; plain: object }[] = []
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
        levels.length = levels.findLastIndex(({ plain }) => plain === this) + 1
        if (levels.some(({ origin }) => origin === current)) {
          return CIRCULAR_TEXT
        }
        if (levels.length >= MAX_DEPTH) {
          return DEPTH_TEXT
        }
        let plain: object
        try {
          const primitive = unboxPrimitive(current)
          if (primitive !== undefined) {
            return typeof primitive === 'bigint' ? `${primitive}` : primitive
          }
          const shape = toJsonShape(current, budget)
          plain = isolate ? readChildren(shape) : shape
        } catch {
          return UNSERIALIZABLE_TEXT
        }
        levels.push({ origin: current, plain })
        return plain
      }
    ) ?? ''
  )
}

/**
 * What plain `JSON.stringify` writes, or `undefined` for a value that needs
 * the care of `stringifyForLog`. That costs a call into JS per value, several
 * times the plain stringify.
 */
export const plainJson = (value: unknown): string | undefined => {
  try {
    return isPlainJson(value, []) ? JSON.stringify(value) : undefined
  } catch {
    // A getter or `toJSON` threw. `stringifyForLog` replaces only that value.
    return undefined
  }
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
  const plain = plainJson(value)
  if (plain !== undefined) {
    return plain
  }
  try {
    return stringifyWithReplacer(value, false)
  } catch {
    // Something inside threw; find it and replace only that.
  }
  try {
    return stringifyWithReplacer(value, true)
  } catch {
    return JSON.stringify(UNSERIALIZABLE_TEXT)
  }
}
