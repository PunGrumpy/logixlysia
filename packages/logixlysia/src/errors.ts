/** The client-safe view of an {@link HttpError} — everything but `internal`. */
export interface HttpErrorPayload {
  code?: string
  fix?: string
  link?: string
  message: string
  status: number
  why?: string
}

const CLIENT_FIELDS = ['code', 'why', 'fix', 'link'] as const

const isOptionalString = (value: unknown): boolean =>
  value === undefined || typeof value === 'string'

/**
 * True for the body `HttpError.toResponse()` sends, after a JSON round trip:
 * `message` is a string, `status` a number, and `code`, `why`, `fix` and
 * `link` are strings when present. Use it where a client parses a response.
 */
export const isHttpErrorPayload = (
  value: unknown
): value is HttpErrorPayload => {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const record = value as Record<string, unknown>
  return (
    typeof record.message === 'string' &&
    typeof record.status === 'number' &&
    CLIENT_FIELDS.every(field => isOptionalString(record[field]))
  )
}

export interface HttpErrorInit {
  /** The underlying error, logged with the line and never serialized into the response. */
  cause?: unknown
  /**
   * Stable, machine-readable identifier the client can branch on, e.g.
   * `PAYMENT_DECLINED`. Unlike `message`, it is safe to depend on: rewording
   * the message does not break a caller.
   */
  code?: string
  /** What the caller should do about it, in plain language. */
  fix?: string
  /**
   * Diagnostics for you, not for the caller: a query, an upstream body, an id.
   * Logged in full, never serialized into the response.
   */
  internal?: unknown
  /** Documentation URL for this failure. */
  link?: string
  /** Why the request failed, in plain language. */
  why?: string
}

/**
 * Statuses from 200 to 599 the Fetch spec forbids a body on. `Response.json`
 * throws for these.
 */
const NULL_BODY_STATUSES = new Set([204, 205, 304])
const MIN_RESPONSE_STATUS = 200
const MAX_RESPONSE_STATUS = 599
const FALLBACK_RESPONSE_STATUS = 500

const isResponseStatus = (status: number): boolean =>
  Number.isInteger(status) &&
  status >= MIN_RESPONSE_STATUS &&
  status <= MAX_RESPONSE_STATUS

/**
 * An HTTP error carrying the context that makes a failure actionable.
 *
 * `code`, `why`, `fix`, and `link` appear in both the log and the response.
 * `internal` and `cause` appear only in the log — `internal` is non-enumerable
 * and both are excluded from `toJSON()`, so no serializer can leak them into a
 * response body.
 *
 * ```ts
 * throw new HttpError(402, 'Card declined', {
 *   code: 'PAYMENT_DECLINED',
 *   why: 'The issuing bank rejected the charge.',
 *   fix: 'Try a different card, or contact your bank.',
 *   link: 'https://docs.example.com/errors/payment-declined',
 *   internal: { gatewayCode: 'do_not_honor', chargeId }
 * })
 * ```
 *
 * A bare `new HttpError(404, 'Not found')` responds with the plain message.
 * Only an error that carries at least one client-facing field responds as
 * JSON. A status no response can carry, anything but an integer from 200 to
 * 599 such as `700`, is stored as 500.
 */
export class HttpError extends Error {
  readonly code?: string
  readonly fix?: string
  declare readonly internal?: unknown
  readonly link?: string
  readonly status: number
  /**
   * Present only when the error carries a client-facing field, so a plain
   * `new HttpError(404, 'Not found')` still renders as the bare message.
   * Elysia calls it to build the response.
   */
  declare readonly toResponse?: () => Response
  readonly why?: string

  constructor(status: number, message: string, init: HttpErrorInit = {}) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause })
    this.status = isResponseStatus(status) ? status : FALLBACK_RESPONSE_STATUS
    this.code = init.code
    this.fix = init.fix
    this.link = init.link
    this.why = init.why

    this.name = 'HttpError'
    Object.defineProperty(this, 'name', { enumerable: false })

    Object.defineProperty(this, 'internal', {
      configurable: true,
      enumerable: false,
      value: init.internal,
      writable: false
    })

    const hasClientFields =
      init.code !== undefined ||
      init.why !== undefined ||
      init.fix !== undefined ||
      init.link !== undefined

    if (hasClientFields) {
      Object.defineProperty(this, 'toResponse', {
        configurable: true,
        enumerable: false,
        value: (): Response => {
          const sent = NULL_BODY_STATUSES.has(this.status)
            ? FALLBACK_RESPONSE_STATUS
            : this.status
          return Response.json(
            { ...this.toJSON(), status: sent },
            { status: sent }
          )
        },
        writable: true
      })
    }
  }

  /**
   * The client-safe payload. `internal` is never part of it; unset fields are
   * `undefined` and so are dropped by `JSON.stringify`.
   */
  toJSON(): HttpErrorPayload {
    return {
      code: this.code,
      fix: this.fix,
      link: this.link,
      message: this.message,
      status: this.status,
      why: this.why
    }
  }
}

/** One entry of {@link defineErrors}. The log level follows from `status`. */
export interface ErrorDefinition {
  fix?: string
  /** Documentation URL for this entry; wins over the catalog's `link`. */
  link?: string
  /** The client-facing message, or a function that builds it from the factory's params. */
  message: string | ((params: never) => string)
  /**
   * Data for your own code that maps the error, such as a retry hint. Read it
   * from the factory or the error it builds; it is never logged or sent to the
   * client.
   */
  meta?: Readonly<Record<string, unknown>>
  /** An HTTP error status, 400 to 599. */
  status: number
  why?: string
}

/** What a call site may add to an error from a catalog. */
export type ErrorFactoryInit = Pick<HttpErrorInit, 'cause' | 'internal'>

/** The `meta` of entry `D`, or `undefined` when the entry declares none. */
type ErrorMeta<D extends ErrorDefinition> = D extends { meta: infer M }
  ? M
  : undefined

/** An error from a {@link defineErrors} factory: an `HttpError` with its entry's `meta`. */
export type CatalogError<M = unknown> = HttpError & {
  readonly meta: M
}

type ErrorFactoryArgs<D extends ErrorDefinition> = D['message'] extends (
  params: infer P
) => string
  ? [params: P, init?: ErrorFactoryInit]
  : [init?: ErrorFactoryInit]

export interface ErrorFactory<
  D extends ErrorDefinition = ErrorDefinition,
  C extends string = string,
  M = unknown
> {
  (...args: ErrorFactoryArgs<D>): CatalogError<M>
  readonly code: C
  /** True for an `HttpError` with this entry's `code`. */
  readonly is: (error: unknown) => error is HttpError
  readonly meta: M
  readonly status: number
}

/**
 * The catalog-wide documentation URL of {@link defineErrors}: one URL for
 * every entry, or a function that builds each entry's URL.
 */
export type ErrorCatalogLink =
  | string
  | ((entry: { code: string; key: string }) => string)

export type ErrorCatalog<
  T extends Record<string, ErrorDefinition>,
  Prefix extends string
> = {
  readonly [K in keyof T & string]: ErrorFactory<
    T[K],
    `${Prefix}${K}`,
    ErrorMeta<T[K]>
  >
}

/** One entry of {@link listErrors}: client-safe data, never `internal`. */
export interface ErrorListEntry {
  code: string
  fix?: string
  link?: string
  /** Absent when the message is built from params. */
  message?: string
  status: number
  why?: string
}

const MIN_ERROR_STATUS = 400
const MAX_ERROR_STATUS = 599
const OPTIONAL_TEXT_FIELDS = ['why', 'fix', 'link'] as const
const DEFINITION_FIELDS = new Set<string>([
  'message',
  'meta',
  'status',
  ...OPTIONAL_TEXT_FIELDS
])

const listEntries = new WeakMap<object, ErrorListEntry>()

const describeType = (value: unknown): string => {
  if (value === null) {
    return 'null'
  }
  return Array.isArray(value) ? 'array' : typeof value
}

const describeValue = (value: unknown): string =>
  typeof value === 'string' ? `'${value}'` : String(value)

const isErrorStatus = (status: unknown): status is number =>
  typeof status === 'number' &&
  Number.isInteger(status) &&
  status >= MIN_ERROR_STATUS &&
  status <= MAX_ERROR_STATUS

const checkDefinition = (key: string, definition: unknown): void => {
  const fail = (detail: string): never => {
    throw new Error(`logixlysia: invalid error definition '${key}' — ${detail}`)
  }
  if (typeof definition !== 'object' || definition === null) {
    fail(`must be an object, got ${describeType(definition)}`)
  }
  const record = definition as Record<string, unknown>
  if (!isErrorStatus(record.status)) {
    fail(
      `status must be an integer from ${MIN_ERROR_STATUS} to ${MAX_ERROR_STATUS}, got ${describeValue(record.status)}`
    )
  }
  if (
    typeof record.message !== 'string' &&
    typeof record.message !== 'function'
  ) {
    fail(
      `message must be a string or a function, got ${describeType(record.message)}`
    )
  }
  for (const field of OPTIONAL_TEXT_FIELDS) {
    if (!isOptionalString(record[field])) {
      fail(`${field} must be a string, got ${describeType(record[field])}`)
    }
  }
  if (record.meta !== undefined && describeType(record.meta) !== 'object') {
    fail(`meta must be an object, got ${describeType(record.meta)}`)
  }
  // A field with no effect would be dropped without a word, and rejecting it
  // in a later release would break the catalogs that carry it.
  const unknown = Object.keys(record).find(
    field => !DEFINITION_FIELDS.has(field)
  )
  if (unknown !== undefined) {
    fail(`unknown field '${unknown}'`)
  }
}

const toListEntry = (
  code: string,
  definition: ErrorDefinition
): ErrorListEntry => {
  const { fix, link, message, status, why } = definition
  return {
    code,
    ...(fix === undefined ? {} : { fix }),
    ...(link === undefined ? {} : { link }),
    ...(typeof message === 'string' ? { message } : {}),
    status,
    ...(why === undefined ? {} : { why })
  }
}

const createFactory = (code: string, definition: ErrorDefinition) => {
  const { fix, link, message, meta, status, why } = definition
  const build = (text: string, init: ErrorFactoryInit | undefined) => {
    const error = new HttpError(status, text, {
      cause: init?.cause,
      code,
      fix,
      internal: init?.internal,
      link,
      why
    })
    // Non-enumerable like `internal`, so a serializer that walks own keys
    // cannot carry it into a log line or a response.
    Object.defineProperty(error, 'meta', { enumerable: false, value: meta })
    return error
  }
  const factory =
    typeof message === 'function'
      ? (params: unknown, init?: ErrorFactoryInit) =>
          build((message as (value: unknown) => string)(params), init)
      : (init?: ErrorFactoryInit) => build(message, init)
  Object.defineProperties(factory, {
    code: { enumerable: true, value: code },
    is: {
      enumerable: true,
      value: (error: unknown): error is HttpError =>
        error instanceof HttpError && error.code === code
    },
    meta: { enumerable: true, value: meta },
    status: { enumerable: true, value: status }
  })
  listEntries.set(factory, toListEntry(code, definition))
  return factory
}

const resolveLink = (
  link: ErrorCatalogLink,
  code: string,
  key: string
): string => {
  const resolved = typeof link === 'string' ? link : link({ code, key })
  if (typeof resolved !== 'string') {
    throw new TypeError(
      `logixlysia: invalid error definition '${key}' — the catalog link function must return a string, got ${describeType(resolved)}`
    )
  }
  return resolved
}

/**
 * Declares each error once and returns one factory per entry. A factory
 * builds an {@link HttpError} whose `code` is `prefix + key`; its `is` checks
 * a caught error, and its `meta` is the entry's `meta`. Throws when an entry
 * is not valid.
 *
 * `link` sets the docs URL of every entry that has none of its own: a string
 * is used as it is, a function gets each entry's `code` and `key`.
 *
 * ```ts
 * const PaymentErrors = defineErrors(
 *   { CARD_DECLINED: { message: 'Card declined', status: 402 } },
 *   { prefix: 'PAYMENT_' }
 * )
 * throw PaymentErrors.CARD_DECLINED()
 * ```
 */
export const defineErrors = <
  const T extends Record<string, ErrorDefinition>,
  const Prefix extends string = ''
>(
  definitions: T,
  options?: { link?: ErrorCatalogLink; prefix?: Prefix }
): ErrorCatalog<T, Prefix> => {
  if (
    typeof definitions !== 'object' ||
    definitions === null ||
    Array.isArray(definitions)
  ) {
    throw new Error(
      `logixlysia: invalid error catalog — definitions must be an object, got ${describeType(definitions)}`
    )
  }
  const prefix: unknown = options?.prefix
  if (!isOptionalString(prefix)) {
    throw new Error(
      `logixlysia: invalid error catalog — prefix must be a string, got ${describeType(prefix)}`
    )
  }
  const link: unknown = options?.link
  if (
    link !== undefined &&
    typeof link !== 'string' &&
    typeof link !== 'function'
  ) {
    throw new Error(
      `logixlysia: invalid error catalog — link must be a string or a function, got ${describeType(link)}`
    )
  }
  // fromEntries defines each key, so an own `__proto__` key stays an entry.
  const catalog: Record<string, unknown> = Object.fromEntries(
    Object.entries(definitions).map(([key, definition]) => {
      checkDefinition(key, definition)
      const code = `${prefix ?? ''}${key}`
      const entry =
        link === undefined || definition.link !== undefined
          ? definition
          : {
              ...definition,
              link: resolveLink(link as ErrorCatalogLink, code, key)
            }
      return [key, createFactory(code, entry)]
    })
  )
  return catalog as ErrorCatalog<T, Prefix>
}

/**
 * The codes of a {@link defineErrors} catalog with their client-facing fields,
 * in definition order, for a docs page. `message` is left out for an entry
 * whose message is built from params.
 */
export const listErrors = (
  catalog: Record<string, ErrorFactory>
): ErrorListEntry[] =>
  Object.entries(catalog).map(([key, factory]) => {
    const entry = listEntries.get(factory)
    if (entry === undefined) {
      throw new Error(
        `logixlysia: listErrors takes a catalog from defineErrors(); '${key}' is not one of its factories`
      )
    }
    return { ...entry }
  })
