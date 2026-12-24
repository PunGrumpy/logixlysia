import { isRecord } from './is-record'
import { readOrUnserializable } from './unserializable'

type ErrorFields = Partial<Record<'message' | 'name' | 'stack', unknown>>

/**
 * Whether the stack of an error can be read. The runtime writes the name and
 * message into it on the first read, and when the own names of the error are
 * listed. When one of the two is a symbol, Bun 1.3 dies there or on the next
 * read.
 */
export const canReadStack = (error: ErrorFields): boolean =>
  [() => error.name, () => error.message].every(
    read => typeof readOrUnserializable(read) !== 'symbol'
  )

/**
 * The enumerable fields of `value`. Not a spread: that lists the hidden fields
 * of an error too, and then Bun 1.3 dies as `canReadStack` describes.
 */
export const copyFields = (value: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.keys(value).map(key => [key, Reflect.get(value, key)])
  )

export const readStack = (error: ErrorFields): unknown =>
  canReadStack(error) ? error.stack : undefined

const readText = (read: () => unknown): string => {
  const value = readOrUnserializable(read)
  return typeof value === 'string' ? value : ''
}

/** How the runtime starts the line of a frame. */
const FRAME_START = '    at '

/**
 * The lines of an error's stack after its name and message. A client can put a
 * line that reads like a frame into either.
 */
export const frameLines = (error: unknown): string[] => {
  if (!isRecord(error)) {
    return []
  }
  const name = readText(() => error.name)
  const message = readText(() => error.message)
  const stack = readText(() => readStack(error))
  const lines = stack.split('\n')
  // A message that quotes this stack was set later, so the stack has another.
  const head = message.includes(stack)
    ? []
    : [name, message].filter(Boolean).join(': ').split('\n')
  // The head ends at the last line both have. The first line can differ: a
  // record is named after the class of its error, and `autoRedact` masks more
  // at the start of a text.
  const end = lines.findLastIndex((line, index) => line === head[index])
  const rest = lines.slice(end + 1)
  // A message that was changed later still has its old lines before the frames.
  const first = rest.findIndex(line => line.startsWith(FRAME_START))
  return rest.slice(Math.max(first, 0))
}
