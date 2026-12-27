import { sanitizeLogText } from './sanitize'

const SYNTHETIC_ORIGIN = 'http://logixlysia.local'
const MAX_JOB_PATH_LENGTH = 1024

/** `new Request` normalises a method it does not know to `GET`, so the label is set on the instance. */
export const labelRequest = (request: Request, method: string): Request =>
  request.method === method
    ? request
    : Object.defineProperty(request, 'method', { value: method })

// A job's URL has its name percent-encoded and its dot segments resolved, so
// the name as given is kept here, keyed by the request or a copy of it.
const jobPaths = new WeakMap<object, string>()

/** True only for a request `runJob` made; a client can send any method, `JOB` included. */
export const isJobRequest = (request: Request): boolean => jobPaths.has(request)

/** The path of a job request as it was named, not cleaned for a sink, or `undefined` for any other request. */
export const jobPath = (request: object): string | undefined =>
  jobPaths.get(request)

/** A job's path as a log line shows it. Masking comes first: an escaped line break ends in a letter, and a cut can take the end off a secret. */
export const printJobPath = (path: string): string =>
  sanitizeLogText(path, MAX_JOB_PATH_LENGTH)

/** The `request.url` a job's records carry: its path as given, not as a URL parser writes it. */
export const jobUrl = (path: string): string =>
  `${SYNTHETIC_ORIGIN}${printJobPath(path)}`

/** Marks `copy`, a stand-in for a job request, as that job with `path`. */
export const markJobCopy = <T extends object>(copy: T, path: string): T => {
  jobPaths.set(copy, path)
  return copy
}

/** A job's path read back from a record's method and `request.url`; `undefined` for any other record. */
export const jobPathOfRecord = (
  method: unknown,
  url: string
): string | undefined =>
  method === 'JOB' && url.startsWith(`${SYNTHETIC_ORIGIN}/`)
    ? url.slice(SYNTHETIC_ORIGIN.length)
    : undefined

export const syntheticRequest = (method: string, path: string): Request => {
  const url = new URL(SYNTHETIC_ORIGIN)
  url.pathname = path
  const request = labelRequest(new Request(url), method)
  if (method === 'JOB') {
    jobPaths.set(request, path.startsWith('/') ? path : `/${path}`)
  }
  return request
}
