export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** An object that is not an array, whatever its prototype. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  isObject(value) && !Array.isArray(value)

export const isPlainObject = (
  value: unknown
): value is Record<string, unknown> => {
  if (!isObject(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Elysia goes by the name of the class. On Node another package, such as
 * `undici` or `node-fetch`, can answer with a class of its own. An app can have
 * a `Response` that is no answer, or a value that throws when it is read.
 */
export const isResponse = (value: unknown): value is Response => {
  try {
    return (
      value instanceof Response ||
      (isObject(value) &&
        value.constructor?.name === 'Response' &&
        typeof (value.headers as Headers | undefined)?.get === 'function')
    )
  } catch {
    return false
  }
}
