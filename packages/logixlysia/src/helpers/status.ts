import { StatusMap } from 'elysia'
import { isObject } from '../utils/is-record'

const DIGITS_ONLY = /^\d+$/u
const WORD_END = /[a-z0-9](?=[A-Z])|[A-Z](?=[A-Z][a-z])/gu
const APOSTROPHES = /['’]/gu
const NON_ALPHANUMERIC = /[^a-z0-9]+/gu

/** One spelling for `Not Found`, `not_found` and `NotFound`. */
const normalizeStatusName = (value: string): string =>
  value
    .replaceAll(WORD_END, '$& ')
    .replaceAll(APOSTROPHES, '')
    .toLowerCase()
    .replaceAll(NON_ALPHANUMERIC, ' ')
    .trim()

const STATUS_BY_NORMALIZED_NAME = new Map<string, number>(
  Object.entries(StatusMap).map(([name, code]) => [
    normalizeStatusName(name),
    code
  ])
)

/**
 * What Elysia's `status(code, body)` returns or throws: a numeric `code` and
 * the `response` body.
 */
export interface StatusResponseLike {
  code: number
  response: unknown
}

/**
 * Reads a `status()` result from either Elysia line: 1.x builds an
 * `ElysiaCustomStatusResponse` with `code`, 2.x an `ElysiaStatus` with
 * `status` and no `response` for a bodiless code. Matched by the class name
 * Elysia's own `mapResponse` checks rather than by `instanceof`, so it still
 * works when the app resolves a second copy of Elysia, and a plain object
 * with the same keys (an API envelope, say) never matches.
 */
export const asStatusResponse = (
  value: unknown
): StatusResponseLike | undefined => {
  try {
    if (!isObject(value) || value instanceof Error) {
      return
    }
    const className = value.constructor?.name
    if (
      className === 'ElysiaCustomStatusResponse' &&
      typeof value.code === 'number' &&
      'response' in value
    ) {
      return { code: value.code, response: value.response }
    }
    if (className === 'ElysiaStatus' && typeof value.status === 'number') {
      return { code: value.status, response: value.response }
    }
  } catch {
    // A thrown value that cannot be read is not a `status()` result.
  }
}

/** What a `status()` result holds, or the value itself. */
export const unwrapStatus = (value: unknown): unknown =>
  asStatusResponse(value)?.response ?? value

export const getStatusCode = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value !== 'string') {
    return 500
  }
  if (DIGITS_ONLY.test(value.trim())) {
    return Number(value)
  }
  return STATUS_BY_NORMALIZED_NAME.get(normalizeStatusName(value)) ?? 500
}

/** `Response.error()` has the status 0. A server cannot send it and answers 500. */
export const sendableStatus = (status: number): number => status || 500

/** What Elysia answers an error with that no hook answers. */
export const errorStatus = (error: unknown): number => {
  const response = asStatusResponse(error)
  if (response) {
    return response.code
  }
  try {
    const status = isObject(error) ? error.status : undefined
    return typeof status === 'number' ? sendableStatus(status) : 500
  } catch {
    // A thrown value that cannot be read has no status of its own.
    return 500
  }
}

export const levelForStatus = (
  status: number
): 'INFO' | 'WARNING' | 'ERROR' => {
  if (status >= 500) {
    return 'ERROR'
  }
  if (status >= 400) {
    return 'WARNING'
  }
  return 'INFO'
}
