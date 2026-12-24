/** How an error names the type of a value an option got. */
export const describeType = (value: unknown): string => {
  if (value === null) {
    return 'null'
  }
  return Array.isArray(value) ? 'array' : typeof value
}

/** How an error quotes a value an option got. */
export const describeValue = (value: unknown): string =>
  typeof value === 'string' ? `'${value}'` : String(value)
