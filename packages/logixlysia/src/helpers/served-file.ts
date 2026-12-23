import { accessSync, constants, statSync } from 'node:fs'
import { asStatusResponse } from './status'

const [bunMajor = 0, bunMinor = 0] = (process.versions.bun ?? '')
  .split('.')
  .map(Number)

/** Up to 1.4 Bun answers 500 for every file it cannot open. */
const STATUS_TELLS_REASON = bunMajor > 1 || bunMinor >= 5

/** What Bun answers from 1.5 on. Any other reason is still a 500. */
const STATUS_BY_CODE: Record<string, number> = {
  EACCES: 403,
  EISDIR: 404,
  ENAMETOOLONG: 404,
  ENOENT: 404,
  ENOTDIR: 404
}

const BODILESS_STATUSES = new Set([204, 205, 304])

/** Bun prints a file, or bytes it has, under the headers: `  FileRef ("a")`. */
const STORED_BODY = /^ {2}\w+ \(/mu

/**
 * Whether Bun already has the whole body, or opens a file for it. It then
 * answers a range and gives the length itself. Reading `body` turns the
 * answer into a stream, which has neither and forgets where a slice ends, so
 * printing the response is the only way to see this and change nothing.
 */
export const holdsStoredBody = (response: Response): boolean => {
  try {
    return STORED_BODY.test(Bun.inspect(response))
  } catch {
    // Not Bun, or a response with an inspector of its own.
    return false
  }
}

/** The name of a returned `Bun.file()`, `file()` or `status(code, file)`. */
const nameOf = (returned: unknown): string | undefined => {
  // Elysia leaves some promises unawaited. `peek` reads one without waiting.
  const value = returned instanceof Promise ? Bun.peek(returned) : returned
  const answer = asStatusResponse(value)?.response ?? value
  const file =
    (answer as object | null)?.constructor?.name === 'ElysiaFile'
      ? (answer as { value?: unknown }).value
      : answer
  return file instanceof Blob ? (file as { name?: string }).name : undefined
}

const openError = (path: string): NodeJS.ErrnoException | undefined => {
  try {
    if (statSync(path).isDirectory()) {
      return Object.assign(
        new Error(`EISDIR: illegal operation on a directory, open '${path}'`),
        { code: 'EISDIR' }
      )
    }
    accessSync(path, constants.R_OK)
  } catch (error) {
    return error as Error
  }
}

/** The same error with the path left out of its text and its fields. */
export const withoutPath = ({ code, message }: NodeJS.ErrnoException): Error =>
  Object.assign(new Error(message.split(',', 1)[0]), { code })

/**
 * Bun opens a returned file after the response left Elysia, and answers in
 * its place when it cannot. Gives that status and the reason, or `undefined`
 * when Bun sends the response or nothing proves that it does not. The calls
 * are synchronous, so the response never waits for them. `hidesPath` is set
 * with `autoRedact`: a path made from the request can repeat a value that is
 * masked in its URL, and nothing in the path tells which part that is.
 */
export const fileFailure = (
  request: Request,
  returned: unknown,
  response: unknown,
  hidesPath: boolean
): { error: Error; status: number } | undefined => {
  // For an answer without a body, whether Bun opens the file depends on its
  // version.
  if (
    !process.versions.bun ||
    !(response instanceof Response) ||
    request.method === 'HEAD' ||
    BODILESS_STATUSES.has(response.status)
  ) {
    return
  }
  try {
    const name = nameOf(returned)
    const error = name === undefined ? undefined : openError(name)
    // An app can rename a file, and a hook can replace it. Printing the
    // response is the only way to see the path it sends without reading it.
    if (error && Bun.inspect(response).includes(`FileRef ("${name}")`)) {
      const known = STATUS_TELLS_REASON && STATUS_BY_CODE[error.code ?? '']
      return {
        error: hidesPath ? withoutPath(error) : error,
        status: known || 500
      }
    }
  } catch {
    // A value that cannot be read is not a file.
  }
}
