import { LineBudget } from './line-budget'
import {
  CIRCULAR_TEXT,
  DEPTH_TEXT,
  readFields,
  readKey,
  REPEATED_TEXT,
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
 * What the `toJSON` of `source` returned. JSON.stringify calls `toJSON` once
 * per value; wrapped, the result's own `toJSON` is not called again.
 */
class ReadToJson {
  readonly source: object
  readonly #result: unknown

  constructor(source: object, result: unknown) {
    this.source = source
    this.#result = result
  }

  toJSON(): unknown {
    return this.#result
  }
}

/**
 * The object of which `current` is what JSON writes, when `held` is what the
 * object around it has: a `toJSON` can return a new object on each call.
 */
const sourceOf = (held: unknown, current: object): object => {
  if (held instanceof ReadToJson) {
    return held.source
  }
  return typeof held === 'object' && held !== null ? held : current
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
      return new ReadToJson(
        child,
        (child as { toJSON: (key: string) => unknown }).toJSON(key)
      )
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

const isEmptyInJson = (value: object): boolean =>
  value instanceof Error || value instanceof Map || value instanceof Set

/**
 * True when plain `JSON.stringify` writes `value` as the replacer below
 * would: no BigInt, Error, Map, Set, custom `toJSON`, cycle, deep nesting or
 * object that `budget` leaves out.
 */
const isPlainJson = (
  value: unknown,
  ancestors: object[],
  budget: LineBudget
): boolean =>
  typeof value === 'object' && value !== null
    ? isPlainObjectJson(value, ancestors, budget)
    : typeof value !== 'bigint'

/** Apart from `isPlainJson`, so that a text or a number does not cost a call of this size. */
const isPlainObjectJson = (
  value: object,
  ancestors: object[],
  budget: LineBudget
): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value)
  // A long list has thousands of these, and each `instanceof` is slow.
  const isBare = prototype === Object.prototype || prototype === Array.prototype
  if (!isBare && value instanceof Date) {
    return true
  }
  if (
    (!isBare && isEmptyInJson(value)) ||
    ancestors.length >= MAX_DEPTH - 1 ||
    ancestors.includes(value) ||
    typeof (value as { toJSON?: unknown }).toJSON === 'function' ||
    !budget.claim(value)
  ) {
    return false
  }
  ancestors.push(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      budget.spend(item)
      if (!isPlainJson(item, ancestors, budget)) {
        return false
      }
    }
  } else {
    // Several times faster than `Object.keys` or `Object.values`.
    for (const key in value) {
      if (isBare || Object.hasOwn(value, key)) {
        const child = (value as Record<string, unknown>)[key]
        budget.spend(child, key)
        if (!isPlainJson(child, ancestors, budget)) {
          return false
        }
      }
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
const stringifyWithReplacer = (
  value: unknown,
  isolate: boolean,
  budget: LineBudget
): string => {
  /** For each object around the one at hand, what its `toJSON` returned and what is written. */
  const levels: { current: object; plain: object; source: object }[] = []
  const errors = errorBudget()
  // A getter does not say which object it returned, and a copy of its holder does.
  let isCopying = isolate
  const toWritten = (
    holder: object,
    key: string,
    current: unknown
  ): unknown => {
    if (typeof current === 'bigint') {
      return current.toString()
    }
    if (typeof current !== 'object' || current === null) {
      return current
    }
    while (levels.length > 0 && levels.at(-1)?.plain !== holder) {
      levels.pop()
    }
    const field = Object.getOwnPropertyDescriptor(holder, key)
    if (field?.get !== undefined) {
      isCopying = true
    }
    const source = sourceOf(field?.value, current)
    if (
      levels.some(level => level.source === source || level.current === current)
    ) {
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
      if (
        !budget.claim(source) ||
        (current !== source && !budget.claim(current))
      ) {
        return REPEATED_TEXT
      }
      const shape = toJsonShape(current, errors)
      plain = isCopying ? readChildren(shape) : shape
    } catch {
      return UNSERIALIZABLE_TEXT
    }
    levels.push({ current, plain, source })
    return plain
  }
  return (
    JSON.stringify(
      value,
      // A `function`, not an arrow, so `this` is the object holding `current`.
      function replacer(this: object, key: string, current: unknown): unknown {
        const written = toWritten(this, key, current)
        // The value itself has the empty name, and nothing is written around it.
        if (key !== '') {
          budget.spend(written, Array.isArray(this) ? undefined : key)
        }
        return written
      }
    ) ?? ''
  )
}

/**
 * What plain `JSON.stringify` writes, or `undefined` for a value that needs
 * the care of `stringifyForLog`. That costs a call into JS per value, several
 * times the plain stringify.
 */
export const plainJson = (
  value: unknown,
  freeLength?: number
): string | undefined => {
  try {
    return isPlainJson(value, [], new LineBudget(freeLength))
      ? JSON.stringify(value)
      : undefined
  } catch {
    // A getter or `toJSON` threw. `stringifyForLog` replaces only that value.
    return undefined
  }
}

/**
 * `stringifyForLog` for one of several values on a line that is long already:
 * what `budget` has seen in the values before it is not written again.
 */
export const stringifyRest = (value: unknown, budget: LineBudget): string => {
  try {
    return stringifyWithReplacer(value, true, budget)
  } catch {
    return JSON.stringify(UNSERIALIZABLE_TEXT)
  }
}

/**
 * `JSON.stringify` for log output that never throws. A BigInt becomes its
 * decimal string and a reference back to one of the value's own ancestors
 * becomes "[Circular]". A value shared by two siblings is written twice, as
 * JSON would, until the text is long: past `freeLength`, 16,384 characters at
 * most, an object the text already holds becomes "[Repeated]". A value nested
 * deeper than 64 levels becomes "[Depth]".
 * An `Error` is written as its `name`, `message`, `cause` and own fields (no
 * stack), an `AggregateError` with its `errors` too, 10 at most over the
 * whole value, a `Map` as an object keyed by `String(key)`, and a `Set` as
 * an array. Anything else that fails, such as a throwing `toJSON` or getter,
 * becomes "[Unserializable]" in its own place; the rest of the value is
 * written. Returns '' when there is nothing to write
 * (`undefined`, a function, a symbol).
 */
export const stringifyForLog = (
  value: unknown,
  freeLength?: number
): string => {
  const plain = plainJson(value, freeLength)
  if (plain !== undefined) {
    return plain
  }
  try {
    return stringifyWithReplacer(value, false, new LineBudget(freeLength))
  } catch {
    // Something inside threw; find it and replace only that.
  }
  return stringifyRest(value, new LineBudget(freeLength))
}
