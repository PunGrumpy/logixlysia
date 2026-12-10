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
 * Statuses the Fetch spec forbids a body on — `Response.json` throws for
 * these, as it does for anything outside 200-599.
 */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304])
const MIN_RESPONSE_STATUS = 200
const MAX_RESPONSE_STATUS = 599
const FALLBACK_RESPONSE_STATUS = 500

const isResponseStatus = (status: number): boolean =>
  Number.isInteger(status) &&
  status >= MIN_RESPONSE_STATUS &&
  status <= MAX_RESPONSE_STATUS

const responseStatus = (status: number): number =>
  isResponseStatus(status) && !NULL_BODY_STATUSES.has(status)
    ? status
    : FALLBACK_RESPONSE_STATUS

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
 * JSON. A status no response can carry, such as `700`, is sent as 500; the
 * error's own `status` keeps the value it was given.
 */
export class HttpError extends Error {
  readonly code?: string
  readonly fix?: string
  declare readonly internal?: unknown
  readonly link?: string
  readonly status: number
  /**
   * Present only when the error carries a client-facing field, or when its
   * status is not an integer from 200 to 599, in which case the bare message
   * is sent with status 500. A plain `new HttpError(404, 'Not found')` has
   * none and still renders as the bare message. Elysia calls it to build the
   * response.
   */
  declare readonly toResponse?: () => Response
  readonly why?: string

  constructor(status: number, message: string, init: HttpErrorInit = {}) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause })
    this.status = status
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
        value: (): Response =>
          Response.json(this.toJSON(), {
            status: responseStatus(this.status)
          }),
        writable: true
      })
    } else if (!isResponseStatus(status)) {
      Object.defineProperty(this, 'toResponse', {
        configurable: true,
        enumerable: false,
        value: (): Response =>
          new Response(this.message, { status: FALLBACK_RESPONSE_STATUS }),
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
