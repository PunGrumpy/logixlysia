import { createOtlpCore } from './adapters/otlp-core'
import {
  createAdapterTransport,
  defaultBody,
  envString,
  flattenMeta,
  getPath,
  idValue,
  stripTrailingSlashes,
  transportError,
  USER_ID_PATH
} from './adapters/shared'
import type {
  AdapterTransport,
  BatchTransportOptions,
  LogEntry
} from './adapters/shared'

const DEFAULT_HOST = 'https://us.i.posthog.com'
const DEFAULT_EVENT_NAME = 'logixlysia_log'
const DEFAULT_DISTINCT_ID = 'logixlysia-server'
const DEFAULT_SESSION_ID_FIELD = 'context.sessionId'
const DEFAULT_SERVICE_NAME = 'logixlysia'

interface PostHogConnection {
  apiKey: string
  host: string
}

const resolveConnection = (
  options: { apiKey?: string; host?: string },
  factory: string
): PostHogConnection => {
  const apiKey = options.apiKey ?? envString('POSTHOG_API_KEY')
  if (!apiKey) {
    throw transportError(
      'PostHog',
      `missing API key. Set POSTHOG_API_KEY or pass apiKey to ${factory}()`
    )
  }
  const host = stripTrailingSlashes(
    options.host ?? envString('POSTHOG_HOST') ?? DEFAULT_HOST
  )
  return { apiKey, host }
}

export interface PostHogTransportOptions extends BatchTransportOptions {
  /**
   * PostHog project API key (`phc_…`).
   * Falls back to the `POSTHOG_API_KEY` environment variable.
   */
  apiKey?: string
  /**
   * Static `distinct_id` used when {@link distinctIdField} resolves to
   * nothing — e.g. a service name for a backend acting as one identity.
   * Events sent under it are identified and build that person's profile.
   * When unset, such events go out under `'logixlysia-server'` as anonymous
   * events (`$process_person_profile: false`), which build no profile.
   */
  distinctId?: string
  /**
   * Dot-notation meta path resolved per log to the event's `distinct_id`,
   * linking logs to PostHog persons. Populate it via
   * `log.mergeContext({ userId })`.
   * @default 'context.userId'
   */
  distinctIdField?: string
  /**
   * Name of the captured event.
   * @default 'logixlysia_log'
   */
  eventName?: string
  /**
   * PostHog instance URL: `https://us.i.posthog.com` (US),
   * `https://eu.i.posthog.com` (EU), or a self-hosted instance.
   * Falls back to `POSTHOG_HOST`.
   * @default 'https://us.i.posthog.com'
   */
  host?: string
  /**
   * Dot-notation meta path resolved per log to the event's `$session_id`
   * property, linking the event to a PostHog session replay. The resolved
   * value replaces a `$session_id` meta key; when it resolves to nothing,
   * that key is kept as it is.
   * @default 'context.sessionId'
   */
  sessionIdField?: string
}

/**
 * Creates a transport that captures logs as PostHog events via the batch API.
 * Meta fields become dot-notation event properties (`request.method`,
 * `context.requestId`, …) usable in filters, insights, and cohorts. Logs
 * carrying a `userId` or `sessionId` in the request context are linked to
 * the PostHog person and session replay.
 *
 * @throws {Error} When no API key is configured.
 */
export const createPostHogTransport = (
  options: PostHogTransportOptions = {}
): AdapterTransport => {
  const { apiKey, host } = resolveConnection(options, 'createPostHogTransport')
  const eventName = options.eventName ?? DEFAULT_EVENT_NAME
  const distinctIdField = options.distinctIdField ?? USER_ID_PATH
  const sessionIdField = options.sessionIdField ?? DEFAULT_SESSION_ID_FIELD

  // One id per entry, reused when a retry or a 413 split sends it again,
  // so PostHog stores it once.
  const eventIds = new WeakMap<LogEntry, string>()
  const eventIdOf = (entry: LogEntry): string => {
    let id = eventIds.get(entry)
    if (id === undefined) {
      id = crypto.randomUUID()
      eventIds.set(entry, id)
    }
    return id
  }

  const toEvent = (entry: LogEntry) => {
    const userId = idValue(getPath(entry.meta, distinctIdField))
    const sessionId = idValue(getPath(entry.meta, sessionIdField))
    return {
      distinct_id: userId ?? options.distinctId ?? DEFAULT_DISTINCT_ID,
      event: eventName,
      properties: {
        // PostHog would look up the sender's address, which is the server's,
        // and move the person there.
        ...(idValue(entry.meta.$ip) === undefined && { $geoip_disable: true }),
        ...flattenMeta(entry.meta),
        ...(sessionId !== undefined && { $session_id: sessionId }),
        // PostHog bills identified events at up to 4x anonymous ones, and
        // the default id is one meaningless person shared by every record.
        ...(userId === undefined &&
          options.distinctId === undefined && {
            $process_person_profile: false
          }),
        level: entry.level,
        message: defaultBody(entry)
      },
      timestamp: entry.timestamp.toISOString(),
      uuid: eventIdOf(entry)
    }
  }

  return createAdapterTransport({
    body: entries =>
      JSON.stringify({ api_key: apiKey, batch: entries.map(toEvent) }),
    headers: { 'Content-Type': 'application/json' },
    name: 'PostHog',
    options,
    url: `${host}/batch/`
  })
}

export interface PostHogLogsTransportOptions extends BatchTransportOptions {
  /**
   * PostHog project API key (`phc_…`), sent as a `Bearer` token.
   * Falls back to the `POSTHOG_API_KEY` environment variable.
   */
  apiKey?: string
  /**
   * Dot-notation meta path resolved per log to the `posthogDistinctId`
   * attribute, linking the log to a PostHog person. The resolved value
   * replaces a top-level `posthogDistinctId` meta key. A log where it
   * resolves to nothing is linked to no one, and keeps any
   * `posthogDistinctId` meta key as it is. Populate it via
   * `log.mergeContext({ userId })`.
   * @default 'context.userId'
   */
  distinctIdField?: string
  /**
   * PostHog instance URL: `https://us.i.posthog.com` (US),
   * `https://eu.i.posthog.com` (EU), or a self-hosted instance.
   * Falls back to `POSTHOG_HOST`.
   * @default 'https://us.i.posthog.com'
   */
  host?: string
  /**
   * Extra OTLP resource attributes merged next to `service.name`.
   * A `service.name` key is used only when `serviceName` is unset.
   */
  resourceAttributes?: Record<string, string>
  /**
   * Value of the `service.name` resource attribute.
   * Falls back to `service.name` in `resourceAttributes`, then
   * `OTEL_SERVICE_NAME`.
   * @default 'logixlysia'
   */
  serviceName?: string
  /**
   * Dot-notation meta path resolved per log to the `sessionId` attribute,
   * linking the log to a PostHog session replay. The resolved value replaces
   * a top-level `sessionId` meta key; when it resolves to nothing, that key
   * is kept as it is.
   * @default 'context.sessionId'
   */
  sessionIdField?: string
}

/**
 * Creates a transport that ships logs to PostHog Logs as OTLP JSON
 * (`ExportLogsServiceRequest`) over HTTP, at `{host}/i/v1/logs`. Meta fields
 * become dot-notation log attributes searchable in the Logs explorer. Logs
 * carrying a `userId` or `sessionId` in the request context are linked to
 * the PostHog person and session replay.
 *
 * @throws {Error} When no API key is configured.
 */
export const createPostHogLogsTransport = (
  options: PostHogLogsTransportOptions = {}
): AdapterTransport => {
  const { apiKey, host } = resolveConnection(
    options,
    'createPostHogLogsTransport'
  )
  const distinctIdField = options.distinctIdField ?? USER_ID_PATH
  const sessionIdField = options.sessionIdField ?? DEFAULT_SESSION_ID_FIELD

  return createOtlpCore({
    attributes: entry => {
      const posthogDistinctId = idValue(getPath(entry.meta, distinctIdField))
      const sessionId = idValue(getPath(entry.meta, sessionIdField))
      return {
        ...(posthogDistinctId && { posthogDistinctId }),
        ...(sessionId && { sessionId })
      }
    },
    headers: { Authorization: `Bearer ${apiKey}` },
    name: 'PostHog',
    options,
    resourceAttributes: options.resourceAttributes ?? {},
    serviceName:
      options.serviceName ??
      options.resourceAttributes?.['service.name'] ??
      envString('OTEL_SERVICE_NAME') ??
      DEFAULT_SERVICE_NAME,
    url: `${host}/i/v1/logs`
  })
}

export type { AdapterTransport } from './adapters/shared'
