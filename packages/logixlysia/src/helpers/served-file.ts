import { accessSync, constants, statSync } from 'node:fs'
import { isErrored, isReadable } from 'node:stream'
import type { ReadableStream as NodeStream } from 'node:stream/web'

const [bunMajor = 0, bunMinor = 0] = (process.versions.bun ?? '')
  .split('.')
  .map(Number)

/**
 * From 1.5 on Bun tells in the status why it cannot open a file, and answers a
 * HEAD with the status of the GET. Before, it answers 500 for every such file
 * and leaves the status of a HEAD alone.
 */
const IS_BUN_1_5 = bunMajor > 1 || bunMinor >= 5

/** What Bun 1.5 answers. Any other reason is still a 500. */
const STATUS_BY_CODE: Record<string, number> = {
  EACCES: 403,
  EISDIR: 404,
  ENAMETOOLONG: 404,
  ENOENT: 404,
  ENOTDIR: 404
}

const BODILESS_STATUSES = new Set([204, 205, 304])
const PARTIAL_CONTENT_STATUS = 206

/** Bun prints a file, or bytes it has, as the last thing: `FileRef ("a")`. */
const STORED_BODY = /bodyUsed: false,\n {4}\w+ \(/u

/** In a list Bun leaves out the headers, which take it the longest. */
const print = (response: Response): string =>
  Bun.inspect([response], { depth: 0 })

const jsc = process.getBuiltinModule?.('bun:jsc') as
  | typeof import('bun:jsc')
  | undefined
const sizeOf = jsc?.estimateShallowMemoryUsageOf
const EMPTY_SIZE = sizeOf?.(new Response(null)) ?? 0

/**
 * Whether Bun surely has bytes of the body of `response`: the text it was made
 * of or, before 1.4, what came in so far of a stream. It counts them in the
 * size of the object, next to the two texts asked for first and the fields that
 * an app added. A print can tell every kind of body, but takes a hundred times
 * longer.
 */
const holdsBytes = (response: Response): boolean =>
  sizeOf !== undefined &&
  !(response.url || response.statusText) &&
  sizeOf(response) > EMPTY_SIZE &&
  Reflect.ownKeys(response).length === 0

/** Responses that hold no stored body. They never get one later. */
const unstored = new WeakSet<Response>()

/**
 * Whether Bun already has the whole body, or opens a file for it. It then
 * answers a range and gives the length itself. Reading `body` turns the
 * answer into a stream, which has neither and forgets where a slice ends, so
 * printing the response is the only way to see this and change nothing.
 */
export const holdsStoredBody = (response: Response): boolean => {
  if (!process.versions.bun || unstored.has(response)) {
    return false
  }
  try {
    if (STORED_BODY.test(print(response))) {
      return true
    }
  } catch {
    // A response with an inspector of its own.
  }
  unstored.add(response)
  return false
}

/**
 * What a response sends. Bun 1.4 gives an empty text a stream that is closed
 * from the start, and once `body` was read it sends it only once.
 */
export const bodyOf = (response: Response): 'none' | 'stored' | 'stream' => {
  if (BODILESS_STATUSES.has(response.status)) {
    return 'none'
  }
  if (holdsStoredBody(response)) {
    return 'stored'
  }
  if ('_toNodeResponse' in response) {
    // `@elysiajs/node` made it, for one request. It forgets the length of what
    // it sends once `body` was read.
    return 'stream'
  }
  const body = response.body as NodeStream | null
  return body === null || (isReadable(body) === false && !isErrored(body))
    ? 'none'
    : 'stream'
}

/** Whether a response sends no body. Most that have one need no print here. */
export const isBodiless = (response: Response): boolean =>
  !holdsBytes(response) && bodyOf(response) === 'none'

/**
 * The headers the app gave a `Response`, read off another one. Reading its own,
 * or printing it, makes Bun write the type of a file or a Blob there, and
 * Elysia prefers that to the type in `set.headers`. Of an object with fields or
 * a class of the app, Bun reads them for the copy too, so nothing can tell.
 */
export const givenHeaders = (response: Response): Headers => {
  if (!process.versions.bun || holdsBytes(response)) {
    return response.headers
  }
  return Object.getPrototypeOf(response) === Response.prototype &&
    Reflect.ownKeys(response).length === 0
    ? new Response(null, response).headers
    : new Headers()
}

/** An answered `Bun.file()` or `file()`. */
const fileOf = (
  answer: unknown
): (Blob & { readonly name?: string }) | undefined => {
  const file =
    (answer as object | null)?.constructor?.name === 'ElysiaFile'
      ? (answer as { value?: unknown }).value
      : answer
  return file instanceof Blob ? file : undefined
}

/** The size of the file, or the error Bun meets when it opens it. */
const sizeOrError = (path: string): number | NodeJS.ErrnoException => {
  try {
    const stats = statSync(path)
    if (stats.isDirectory()) {
      return Object.assign(
        new Error(`EISDIR: illegal operation on a directory, open '${path}'`),
        { code: 'EISDIR' }
      )
    }
    accessSync(path, constants.R_OK)
    return stats.size
  } catch (error) {
    return error as Error
  }
}

/**
 * Whether Bun answers with a 206. It does so for a response with a range that
 * sends less than the `size` bytes of its file. A part that ends past the end
 * of the file does only if it starts after the first byte, and only the print
 * of the file tells where it starts. Bun 1.5 sends all of a file that grew
 * since its size was read, but nothing tells that file from a part of it.
 */
const sendsPart = (file: Blob, size: number, headers: Headers): boolean =>
  headers.has('content-range') &&
  size > 0 &&
  (file.size < size ||
    (file.size > size && Bun.inspect(file).includes('\n  offset: ')))

/** The same error with the path left out of its text and its fields. */
export const withoutPath = ({ code, message }: NodeJS.ErrnoException): Error =>
  Object.assign(new Error(message.split(',', 1)[0]), { code })

/**
 * Bun opens a returned file after the response left Elysia. When it cannot, it
 * answers in the place of the response, and when it sends only a part of the
 * file it makes the status a 206. Gives that status and the reason for an
 * error, or `undefined` when Bun sends the status of the response or nothing
 * proves that it does not. The calls are synchronous, so the response never
 * waits for them. `hidesPath` is set with `autoRedact`: a path made from the
 * request can repeat a value that is masked in its URL, and nothing in the
 * path tells which part that is.
 */
export const fileAnswer = (
  request: Request,
  returned: unknown,
  response: unknown,
  hidesPath: boolean
): { error?: Error; status: number } | undefined => {
  // For a status without a body, whether Bun opens the file depends on its
  // version.
  if (
    !process.versions.bun ||
    !(response instanceof Response) ||
    (request.method === 'HEAD' && !IS_BUN_1_5) ||
    BODILESS_STATUSES.has(response.status)
  ) {
    return
  }
  try {
    const file = fileOf(returned)
    if (file?.name === undefined) {
      return
    }
    const found = sizeOrError(file.name)
    if (
      typeof found === 'number' &&
      !sendsPart(file, found, response.headers)
    ) {
      return
    }
    // An app can rename a file, and a hook can replace it. Printing the
    // response is the only way to see the path it sends without reading it.
    if (!print(response).includes(`FileRef ("${file.name}")`)) {
      return
    }
    if (typeof found === 'number') {
      return { status: PARTIAL_CONTENT_STATUS }
    }
    const known = IS_BUN_1_5 && STATUS_BY_CODE[found.code ?? '']
    return {
      error: hidesPath ? withoutPath(found) : found,
      status: known || 500
    }
  } catch {
    // A value that cannot be read is not a file.
  }
}
