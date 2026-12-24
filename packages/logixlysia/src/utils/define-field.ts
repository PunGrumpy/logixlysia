/**
 * Adds an own field. A name that `target` inherits, such as `__proto__`, is
 * defined: assigning it would call a setter, or throw in an app that froze
 * `Object.prototype`.
 */
export const defineField = (
  target: Record<string, unknown>,
  field: string,
  value: unknown
): void => {
  if (field in target) {
    Object.defineProperty(target, field, {
      configurable: true,
      enumerable: true,
      value,
      writable: true
    })
  } else {
    target[field] = value
  }
}
