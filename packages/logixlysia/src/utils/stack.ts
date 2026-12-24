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

/** Whether a line starts as the runtime starts a frame. */
const isFrame = (line: string): boolean => line.startsWith('    at ')

/**
 * The lines of an error's stack after its name and message. A client can put a
 * line that reads like a frame into either, so one that they have too is not a
 * frame. A message that was replaced later no longer has it, and then nothing
 * tells the two apart.
 */
export const frameLines = (error: unknown): string[] => {
  if (!isRecord(error)) {
    return []
  }
  const name = readText(() => error.name)
  const message = readText(() => error.message)
  const stack = readText(() => readStack(error))
  const lines = stack.split('\n')
  // The lines of the text that read like frames, the first one last. They are
  // compared one by one, as a search for a long line can take seconds.
  const quoted = [name, message]
    .filter(Boolean)
    .join(': ')
    .split('\n')
    .filter(isFrame)
    .toReversed()
  // They come in the order of the text, and a frame can equal one of them.
  const first = lines.findIndex(line => {
    if (!isFrame(line)) {
      return false
    }
    let quote = quoted.pop()
    while (quote !== undefined && !quote.startsWith(line)) {
      quote = quoted.pop()
    }
    return quote === undefined
  })
  if (first !== -1) {
    return lines.slice(first)
  }
  // Either there are no frames, or the message quotes them.
  const isOnlyText = stack.endsWith(message) && stack !== message
  return isOnlyText ? [] : lines.slice(Math.max(lines.findIndex(isFrame), 0))
}
