import { asStatusResponse } from '../helpers/status'
import { isObject, isRecord } from './is-record'
import {
  aggregatedErrors,
  errorBudget,
  firstItems,
  unboxPrimitive
} from './json'
import type { ItemBudget } from './json'
import { REDACTED_TEXT } from './redact'
import { toText } from './sanitize'
import { readStack } from './stack'
import { STATUS_TEXT } from './status-text'
import {
  readKey,
  readOrUnserializable,
  UNSERIALIZABLE_TEXT
} from './unserializable'

type Fields = Record<string, unknown>

const isPlainObject = (value: unknown): value is Fields => {
  if (!isRecord(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Elysia copies a `status(code, body)` body into `error.message`, so a message
// is not always a string.
export const parseError = (error: unknown): string => {
  if (error instanceof Error) {
    return toText(readKey(error, 'message'))
  }
  if (isRecord(error) && unboxPrimitive(error) === undefined) {
    return 'message' in error && typeof error.message === 'string'
      ? toText(error.message)
      : 'Non-Error object'
  }
  return String(readOrUnserializable(() => String(error)))
}

export const isStructuredError = (value: unknown): value is Fields =>
  isObject(value) &&
  ('why' in value ||
    'fix' in value ||
    'link' in value ||
    'code' in value ||
    'internal' in value) &&
  // Every boxed string has a `link` method.
  unboxPrimitive(value) === undefined

interface NormalizedLoggedError {
  error: Fields
  message: string
}

// `type` is the part of the request that failed; Elysia 2's exported
// `Validator` leaves it out when the app calls it directly.
const hasElysia2Fields = ({ errors, type }: Fields): boolean =>
  (type === undefined || typeof type === 'string') && Array.isArray(errors)

// Told apart by `code`, not by name: a minifier renames Elysia's class, and
// Mongoose, Sequelize and apps name their own errors `ValidationError`.
// Elysia 1.x spells it `VALIDATION`, 2.x `validation`; an app's own error
// may use the lowercase one too, so 2.x's also needs Elysia's own fields.
const isValidationError = (error: unknown): error is Error & Fields => {
  if (!(error instanceof Error)) {
    return false
  }
  const fields = error as Error & Fields
  return (
    fields.code === 'VALIDATION' ||
    (fields.code === 'validation' && hasElysia2Fields(fields))
  )
}

const textOf = (failure: unknown, key: string): string =>
  isObject(failure) && key in failure ? String(failure[key]) : ''

const pointerSegment = (segment: unknown): string => {
  const key = isObject(segment) && 'key' in segment ? segment.key : segment
  return String(key).replaceAll('~', '~0').replaceAll('/', '~1')
}

/**
 * A TypeBox failure carries its JSON Pointer as `instancePath`; a Standard
 * Schema issue (Zod, Valibot, ArkType) gives its location as an array of
 * keys, which is turned into the same pointer.
 */
const pointerOf = (failure: unknown): string => {
  const pointer = textOf(failure, 'instancePath')
  if (pointer || !isObject(failure)) {
    return pointer
  }
  const { path } = failure
  return Array.isArray(path) && path.length > 0
    ? `/${path.map(pointerSegment).join('/')}`
    : ''
}

interface ValidationFailure {
  message?: string
  path: string
}

/**
 * Each failure's JSON Pointer and, when wanted, its message. Elysia 1.x gives
 * the pointer as a failure's `path`; 2.x writes a dotted `path` that cannot
 * tell a nested key from one containing a dot, and keeps the pointer on
 * `errors`. A failure also carries the value that failed (1.x in `value` and
 * in some summaries, Standard Schema issues in `input`), under a name the
 * `autoRedact` key rule cannot tie to the field, so nothing else is kept.
 * A message is the validator's free text and can quote any submitted value,
 * whatever the failure's path says, so `maskMessages` replaces every one.
 * `all` is read once: on 1.x it runs the validator again.
 */
const validationFailures = (
  error: Fields,
  withMessages: boolean,
  maskMessages: boolean
): ValidationFailure[] => {
  try {
    const { errors } = error
    const fromErrors = Array.isArray(errors)
    const list = fromErrors ? errors : error.all
    return (Array.isArray(list) ? list : []).map(failure => {
      const path = fromErrors ? pointerOf(failure) : textOf(failure, 'path')
      if (!withMessages) {
        return { path }
      }
      return {
        message: maskMessages ? REDACTED_TEXT : textOf(failure, 'message'),
        path
      }
    })
  } catch {
    return []
  }
}

const readField = (error: unknown, field: string): unknown => {
  try {
    return (error as Fields)[field]
  } catch {
    return undefined
  }
}

/**
 * What is logged for a validation error, or `undefined` when the error takes
 * the generic path. Elysia 1.x writes the submitted value into the message,
 * so that message is never logged. The value goes in `found` instead, where
 * `autoRedact` masks its sensitive keys.
 *
 * Reading the failures can run the validator again, and any field can throw;
 * neither may cost the log line.
 */
const normalizeValidationError = (
  error: unknown,
  logErrorPayload: boolean,
  maskMessages: boolean
): NormalizedLoggedError | undefined => {
  let isReadable = true
  try {
    if (!isValidationError(error)) {
      return undefined
    }
    // An application error that merely has `code: 'VALIDATION'` keeps its own
    // message. `in` does not run Elysia 1.x's `all` getter.
    if (logErrorPayload && !('all' in error || Array.isArray(error.errors))) {
      return undefined
    }
  } catch {
    // An error that cannot be told apart is summed up without its data.
    isReadable = false
  }

  const failures = isReadable
    ? validationFailures(error as Fields, logErrorPayload, maskMessages)
    : []
  const found =
    isReadable && logErrorPayload ? readField(error, 'value') : undefined
  const type = readField(error, 'type')
  const scope = typeof type === 'string' ? type : 'request'
  const paths = failures.map(failure => failure.path).filter(Boolean)
  const summary = `Validation failed (${scope})`
  const message = paths.length > 0 ? `${summary}: ${paths.join(', ')}` : summary
  const record: Fields = {
    failedPaths: paths,
    message,
    name: 'ValidationError',
    type: scope
  }
  if (logErrorPayload) {
    record.found = found
    record.errors = failures
  }
  return { error: record, message }
}

const STRUCTURED_ERROR_KEYS = [
  'code',
  'fix',
  'internal',
  'link',
  'message',
  'name',
  'status',
  'why'
] as const

const copyStructuredErrorFields = (record: Fields): Fields => {
  const safe: Fields = {}
  for (const key of STRUCTURED_ERROR_KEYS) {
    const value = readKey(record, key)
    if (value !== undefined) {
      safe[key] = value
    }
  }
  return safe
}

/** The message for an AggregateError that has none, as from `Promise.any`. */
const summarizeErrors = (count: number, listed: unknown[]): string => {
  const counted = `${count} ${count === 1 ? 'error' : 'errors'}`
  for (const entry of listed) {
    const reason = readOrUnserializable(() => parseError(entry))
    if (reason !== '') {
      return `${counted}: ${reason}`
    }
  }
  return counted
}

/** Shared by `cause` and an AggregateError's `errors`. */
const MAX_CAUSE_DEPTH = 3
const FIRST_SERVER_ERROR_STATUS = 500

/** What the errors of one line share. */
interface ErrorLine {
  budget: ItemBudget
  logErrorPayload: boolean
  maskFailureMessages: boolean
}

const normalizeNested = (
  value: unknown,
  line: ErrorLine,
  depth: number
): unknown =>
  value instanceof Error || isStructuredError(value) || isPlainObject(value)
    ? normalizeReadable(value, line, depth + 1).error
    : value

const attachCause = (
  safe: Fields,
  source: Fields,
  line: ErrorLine,
  depth: number,
  isParseError = false
): void => {
  try {
    const { cause } = source
    if (cause === undefined || depth >= MAX_CAUSE_DEPTH) {
      return
    }
    // Elysia's ParseError carries the runtime's SyntaxError as its cause, and
    // that message quotes the request body it failed to parse. Elysia 1.x
    // sets its code to `PARSE`, 2.x to `parse`.
    if (line.logErrorPayload || !isParseError) {
      safe.cause = normalizeNested(cause, line, depth)
    } else if (cause instanceof Error) {
      safe.cause = { name: cause.name }
    }
  } catch {
    safe.cause = UNSERIALIZABLE_TEXT
  }
}

/** Adds what an AggregateError holds, and a message when it has none. */
const attachErrors = (
  safe: Fields,
  held: unknown,
  line: ErrorLine,
  depth: number
): void => {
  // An entry past `left` is not an error but how many were left out.
  const { left } = line.budget
  if (depth < MAX_CAUSE_DEPTH) {
    safe.errors = readOrUnserializable(() => {
      const listed = firstItems(held, line.budget)
      return Array.isArray(listed)
        ? listed.map(entry =>
            readOrUnserializable(() => normalizeNested(entry, line, depth))
          )
        : listed
    })
  }
  if (Array.isArray(held) && toText(safe.message) === '') {
    safe.message = summarizeErrors(
      held.length,
      Array.isArray(safe.errors) ? safe.errors.slice(0, left) : []
    )
  }
}

/**
 * Native subclasses (e.g. `class HttpError extends Error`) don't set `.name`
 * unless the author overrides it, so it reads back as the generic "Error".
 * Prefer the constructor name in that case.
 */
const readErrorName = (error: Error): unknown => {
  try {
    return error.name === 'Error'
      ? (error.constructor?.name ?? error.name)
      : error.name
  } catch {
    return UNSERIALIZABLE_TEXT
  }
}

const normalizeReadable = (
  error: unknown,
  line: ErrorLine,
  depth: number
): NormalizedLoggedError => {
  const statusResponse = asStatusResponse(error)
  if (statusResponse) {
    const { code, response } = statusResponse
    const message =
      typeof response === 'string' && response !== ''
        ? response
        : (STATUS_TEXT[code] ?? `HTTP ${code}`)
    return {
      error: { message, name: 'StatusResponse', status: code },
      message
    }
  }

  const validation = normalizeValidationError(
    error,
    line.logErrorPayload,
    line.maskFailureMessages
  )
  if (validation) {
    return validation
  }

  if (error instanceof Error) {
    const source = error as Error & Fields
    const safe = copyStructuredErrorFields(source)
    safe.message = readKey(error, 'message')
    safe.name = readErrorName(error)
    const { code, status } = safe
    const isClientError =
      typeof status === 'number' && status < FIRST_SERVER_ERROR_STATUS
    const stack = isClientError ? undefined : readStack(error)
    if (stack !== undefined) {
      safe.stack = stack
    }
    const held = aggregatedErrors(error)
    if (held !== undefined) {
      attachErrors(safe, held, line, depth)
    }
    const isParseError =
      typeof code === 'string' && code.toUpperCase() === 'PARSE'
    attachCause(safe, source, line, depth, isParseError)
    return { error: safe, message: toText(safe.message) }
  }

  const isPlain = isPlainObject(error)
  const message = parseError(error)
  if (isPlain || isStructuredError(error)) {
    const record = isPlain
      ? Object.fromEntries(
          Object.keys(error).map(key => [key, readKey(error, key)])
        )
      : copyStructuredErrorFields(error)
    record.message = message
    // A raw cause would defeat the depth cap and any cycle in the chain.
    delete record.cause
    attachCause(record, error, line, depth)
    return { error: record, message }
  }
  return {
    error: { message, value: readOrUnserializable(() => String(error)) },
    message
  }
}

/** The error as a record. It never throws, whatever `error` is. */
export const normalizeLoggedError = (
  error: unknown,
  logErrorPayload: boolean,
  maskFailureMessages = false
): NormalizedLoggedError => {
  try {
    const budget = errorBudget()
    return normalizeReadable(
      error,
      { budget, logErrorPayload, maskFailureMessages },
      0
    )
  } catch {
    return {
      error: { message: UNSERIALIZABLE_TEXT },
      message: UNSERIALIZABLE_TEXT
    }
  }
}
