import { isRecord } from './is-record'
import { readOrUnserializable } from './unserializable'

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
  const [name = '', message = '', stack = ''] = [
    'name',
    'message',
    'stack'
  ].map(key => {
    const value = readOrUnserializable(() => error[key])
    return typeof value === 'string' ? value : ''
  })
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
