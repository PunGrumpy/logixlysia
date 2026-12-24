import { StatusMap } from 'elysia'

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
    if (typeof value !== 'object' || value === null || value instanceof Error) {
      return
    }
    const fields = value as {
      code?: unknown
      constructor?: { name?: string }
      response?: unknown
      status?: unknown
    }
    const className = fields.constructor?.name
    if (
      className === 'ElysiaCustomStatusResponse' &&
      typeof fields.code === 'number' &&
      'response' in value
    ) {
      return value as StatusResponseLike
    }
    if (className === 'ElysiaStatus' && typeof fields.status === 'number') {
      return { code: fields.status, response: fields.response }
    }
  } catch {
    // A thrown value that cannot be read is not a `status()` result.
  }
}

export const isStatusResponse = (value: unknown): boolean =>
  asStatusResponse(value) !== undefined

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
