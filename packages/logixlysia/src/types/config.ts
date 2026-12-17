import type { LoggerOptions as PinoLoggerOptions } from 'pino'
import type { LogLevel } from './core'
import type { EnricherLike } from './enricher'

/** What a transport is told about a record besides its level, message and meta. */
export interface LogDetails {
  /**
   * When the record was logged. For a record replayed by tail sampling or
   * delayed by redaction, this is earlier than when the transport is called.
   */
  time: Date
}

export interface Transport {
  /**
   * Flush, then release held resources (sockets, timers, buffers). Must be
   * idempotent. The plugin never calls this automatically; it is reached
   * through `flushLogixlysia(options, { close: true })`. After it resolves,
   * further `log()` calls should be dropped rather than throw. Given a
   * `timeoutMs`, the plugin passes `{ signal }`, which aborts at that
   * deadline; it stops waiting then whether or not the transport reads it.
   */
  close?: (options?: { signal?: AbortSignal }) => void | Promise<void>
  /**
   * Drain any queued or batched entries. Called during graceful shutdown
   * (see `OutputConfig.flushTimeoutMs`) and may be called directly, e.g.
   * before a serverless function is frozen. Omit when `log()` already
   * writes durably. Errors are reported like `log()` errors and do not
   * stop other transports from flushing. Under a deadline the plugin
   * passes `{ signal }`, as for `close`; without one it passes nothing.
   */
  flush?: (options?: { signal?: AbortSignal }) => void | Promise<void>
  log: (
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
    details?: LogDetails
  ) => void | Promise<void>
  /**
   * The lowest level this transport receives; quieter records skip it and are
   * not counted as dropped. Leave it out to receive every level. Any other
   * value throws when the plugin is created.
   */
  minLevel?: LogLevel
}

export interface LogRotationConfig {
  compress?: boolean
  compression?: 'gzip'
  /**
   * Rotate when the live file's age reaches a fixed interval. The age is
   * checked before each write, so the first line written after the interval
   * goes into the new file. An empty file is not rotated. An idle process
   * rotates on its next write, not on a timer.
   * Format: number + 'h' | 'd' | 'w', e.g. '12h', '1d', '1w'.
   */
  interval?: string
  /**
   * Keep at most N files or keep files for a duration like '7d'. A numeric
   * value must be a positive integer; `0` or a negative number is rejected.
   */
  maxFiles?: number | string
  /**
   * Max log file size before rotation, e.g. '10m', '5k', or a byte count.
   */
  maxSize?: string | number
}

export interface LogFilter {
  /**
   * Array of log levels to allow. If specified, only logs with these levels will be processed.
   * If not specified, all log levels will be allowed.
   */
  level?: LogLevel[]
  /**
   * Globs on the request pathname (no query string). When set, only requests
   * matching one of them are logged, whatever the record: the access line,
   * `log.*` calls in the handler, error lines and WebSocket lines. An empty
   * array puts no limit on paths. Same globs as `sampling.tail.paths`: `**`
   * crosses `/`, `*` and `?` do not.
   *
   * WebSocket lines match the path given to `wrapWs`, as written.
   */
  include?: string[]
  /**
   * Globs on the request pathname. A matching request writes no record at
   * all, and does no work to build one. Beats `include`. Same globs as
   * `include`.
   */
  exclude?: string[]
  /**
   * Hides the access line for matching paths. `exclude` beats `include`. A
   * status of 400 or above, a thrown error and a handler's own log lines are
   * never hidden. Uses the globs of `sampling.tail.paths`.
   */
  accessLine?: {
    exclude?: string[]
    include?: string[]
  }
}

/**
 * Percentage of records to keep per level, `0`–`100`. Levels left out keep
 * everything, so `{ INFO: 10 }` thins access logs while every `ERROR` still
 * reaches the sinks.
 */
export type HeadSamplingConfig = Partial<Record<LogLevel, number>>

/** How a request finished, matched against {@link TailSamplingConfig}. */
export interface RequestOutcome {
  /**
   * A copy of the fields merged into the request so far, one level deep.
   * Replacing a key on it does not change what later lines carry; an object
   * nested in it is the request's own, so do not mutate it.
   */
  context: Readonly<Record<string, unknown>>
  durationMs: number
  /**
   * The value recorded for a failed request, such as what a handler or a
   * hook threw, or what a generator or SSE response failed with after its
   * first chunk. It is the thrown value itself, not a copy. Absent when
   * nothing was recorded, and for a thrown `status()` result, which is a
   * response.
   */
  error?: unknown
  /**
   * The request's HTTP method as the request carries it; `JOB` for a job run
   * with `runJob`. The plugin always sets it. It is optional so
   * an outcome built by hand for `resolveSampling().finalize` stays valid.
   */
  method?: string
  pathname: string
  /** The status the client got, also for a response that failed mid-stream. */
  status: number
}

/**
 * Conditions that rescue a request's head-dropped records once its outcome is
 * known. Rules are OR-ed: any single match replays the whole request.
 */
export interface TailSamplingConfig {
  /** Rescue when the request took at least this many milliseconds. */
  durationMs?: number
  /**
   * Rescue when this returns `true`, for a rule the other fields cannot state.
   * A predicate that throws is reported to `onError` and counts as no match.
   */
  keep?: (outcome: RequestOutcome) => boolean
  /**
   * Rescue when the request pathname matches one of these globs.
   * `**` crosses `/`, `*` and `?` do not — e.g. `/checkout/**`.
   */
  paths?: string[]
  /**
   * Rescue when the response status is at or above this code, e.g. `400`.
   * A request that ended in an error the plugin logs at `ERROR` counts as a
   * `500` here when the client got less than `400`, such as a stream that
   * failed after its status went out.
   */
  status?: number
}

export interface SamplingConfig {
  /**
   * Head sampling: the share of records kept per level, decided as each record
   * is emitted. Without this, sampling is off — `tail` alone rescues nothing,
   * because only head-dropped records are buffered.
   */
  head?: HeadSamplingConfig
  /**
   * Cap on records buffered per request while awaiting a tail verdict.
   * Records past the cap are dropped.
   * @default 100
   */
  maxBufferedPerRequest?: number
  /**
   * Tail sampling: replays a request's head-dropped records when the finished
   * request matches, so failures and slow paths keep their full log trail.
   */
  tail?: TailSamplingConfig
}

/**
 * Configuration for pino-pretty transport output.
 *
 * - `true`: Enable pretty printing with default options
 * - `false` or `undefined`: Disable pretty printing
 * - Object: Enable with custom pino-pretty options (colorize, translateTime, messageKey, errorKey, etc.)
 *
 * @see https://github.com/pinojs/pino-pretty#options
 */
export type PrettyPrintConfig = boolean | Record<string, unknown>

export type LogPreset = 'dev' | 'prod' | 'json'

/** Context passed to {@link Options.config.onError} when a sink fails. */
export interface SinkErrorContext {
  error: unknown
  sink:
    | 'enricher'
    | 'file'
    | 'format'
    | 'rotation'
    | 'sampling'
    | 'shutdown'
    | 'transport'
}

export interface RequestIdConfig {
  /**
   * Set to `false` to turn request IDs off while keeping the object form.
   * @default true
   */
  enabled?: boolean
  /**
   * Custom ID generator function. Its result must be 1-128 characters of
   * `A-Z a-z 0-9 . _ -`; anything else is reported through `onError` and
   * replaced with `crypto.randomUUID()`.
   * @default crypto.randomUUID()
   */
  generator?: () => string
  /**
   * Header name to read from the incoming request and write to the response.
   * @default 'X-Request-Id'
   */
  header?: string
}

export interface FormattingConfig {
  /**
   * What the console prints per record. `'text'` is the human line and its
   * context tree. `'json'` is one line of JSON with `timestamp`, `level`,
   * `message`, `request`, `status`, `durationMs`, `context` and `error`, the
   * record transports receive. The text-only settings (`customLogFormat`,
   * `useColors`, `showContextTree`, `contextDepth`, `timestamp`) do not
   * apply to it. The `json` and `prod` presets set `'json'`. The file sink
   * has its own switch, `fileFormat`.
   * @default 'text'
   */
  consoleFormat?: 'json' | 'text'
  /** How many object nesting levels to expand in the context tree; default 2. */
  contextDepth?: number
  customLogFormat?: string
  /**
   * What the log file gets per record. `'text'` is the plain line: time,
   * level, method, path, status, duration, message and context. `'json'` is
   * the JSON console line, one object per line, with the same keys and the
   * same redaction. Rotation and retention work the same for both. No preset
   * sets it.
   * @default 'text'
   */
  fileFormat?: 'json' | 'text'
  ip?: boolean
  /** Include query parameters in the logged URL path; default false. Also governs the `request.url` handed to transports. */
  logQueryParams?: boolean
  /** Service name. The text line shows it as `[name]` through the `{service}` token, and the JSON console line and every transport record carry it as `service`. */
  service?: string
  /** Render `data.context` as tree lines under the main log line; default true. */
  showContextTree?: boolean
  /**
   * Print the startup message when the server starts. Defaults to `true`, or
   * `false` when `consoleFormat` is `'json'` or `useTransportsOnly` or
   * `disableInternalLogger` is `true`. The `dev` preset sets it to `true`.
   */
  showStartupMessage?: boolean
  /**
   * Duration (ms) below this uses green; default 500. Must be a finite
   * non-negative number, and must not exceed `verySlowThreshold` when both
   * are set. Set alone, it raises the default `verySlowThreshold` to match
   * when it is higher.
   */
  slowThreshold?: number
  startupMessageFormat?: 'simple' | 'banner'
  timestamp?: {
    /**
     * A `yyyy`/`mm`/`dd`/`HH`/`MM`/`ss`/`SSS` token pattern, e.g.
     * `'yyyy-mm-dd HH:MM:ss'`, rendered with local time. Also accepts
     * pino-pretty's prefixed forms: `'SYS:standard'` or `'SYS:<pattern>'`
     * for local time, and `'UTC:standard'` or `'UTC:<pattern>'` for UTC.
     * `standard` expands to `yyyy-mm-dd HH:MM:ss.SSS`. With
     * `pino.prettyPrint` on and no `pino.transport`, a pattern also formats
     * the time on `store.pino` lines as on the text console line, except
     * that `standard` keeps pino-pretty's own form, which ends with the zone
     * offset. A
     * `translateTime` inside `pino.prettyPrint` is passed to pino-pretty as
     * written.
     */
    translateTime?: string
  }
  useColors?: boolean
  /**
   * Duration (ms) at or above this uses red + `{speed}` badge; default 1000.
   * Must be a finite non-negative number, and must be at least `slowThreshold`
   * when both are set. Set alone, it lowers the default `slowThreshold` to
   * match when it is lower.
   */
  verySlowThreshold?: number
}

export interface OutputConfig {
  disableFileLogging?: boolean
  disableInternalLogger?: boolean
  /**
   * How long the plugin waits for transports and the file sink to flush
   * when the app stops. `0` starts the flush but does not wait. Transports
   * receive the deadline as `{ signal }`; past it, the retries of the
   * built-in adapters no longer hold the process open.
   * @default 5000
   */
  flushTimeoutMs?: number
  /**
   * Keeps a serverless function alive until each request's logs are
   * delivered. After a request's or a `runJob` job's final line, the plugin
   * flushes every transport and the file sink, bounded by `flushTimeoutMs`,
   * and passes that promise here; it never rejects. On Vercel the plugin finds
   * the request's `waitUntil` when this is unset; on another platform, pass
   * its function. Leave unset on a long-running server, where batches are sent
   * on their interval and at shutdown.
   */
  waitUntil?: (promise: Promise<void>) => void
  /** Directory mode for created log directories. @default 0o700 */
  logDirMode?: number
  /** File mode for created log files. @default 0o600 */
  logFileMode?: number
  logFilePath?: string
  logRotation?: LogRotationConfig
  /**
   * Called when a sink (transport, file, rotation) or an enricher fails, or
   * when building or printing a log record fails (`sink: 'format'`). Errors
   * thrown by the hook itself are swallowed. When absent, failures go to
   * stderr (rate-limited for transports, file writes, rotation, enrichers
   * and formatting).
   */
  onError?: (context: SinkErrorContext) => void
  transports?: Transport[]
  useTransportsOnly?: boolean
}

export interface RedactionConfig {
  /**
   * Automatically redact sensitive information (PII and secrets) from logs.
   * Masks values under sensitive key names and, in strings and deeply nested
   * objects, emails, IP addresses, Luhn-valid payment card numbers, IBANs, JWTs,
   * URL passwords, `Bearer` and `Basic` credentials, API keys with a
   * well-known prefix and PEM private key blocks.
   * @default false
   */
  autoRedact?: boolean

  /**
   * Log the offending payload (`found`/`errors`) from validation errors.
   * Off by default: request bodies routinely contain credentials.
   * @default false
   */
  logErrorPayload?: boolean

  /**
   * Additional key/header names (case-insensitive; `-`/`_`/camelCase variants
   * are normalized) whose values are redacted when `autoRedact` is enabled.
   * Extends the built-in list (authorization, cookie, x-api-key, password,
   * secret, token, session, …). The same key-name matching also applies to
   * query-string parameter names in the logged request URL.
   */
  redactKeys?: string[]
  /**
   * Extra value shapes to mask when `autoRedact` is on, e.g. `/cust_[a-z0-9]+/`.
   * Runs on every string a record carries, and on each URL path segment, each
   * decoded query value and each header value, so a pattern cannot span a `/`.
   * Numbers and object keys are not scanned. Does not apply to `store.pino`.
   */
  redactPatterns?: RegExp[]
}

export interface RequestTrackingConfig {
  /** Skip automatic WebSocket lifecycle logs from `wrapWs`; default false. */
  disableWebSocketLogging?: boolean

  /**
   * Context contributors run on every request. Whatever they return is merged
   * into the request context, so the fields reach the console tree, file logs,
   * and every transport at once.
   *
   * Each entry is either an `Enricher` (a `request` phase, a `response`
   * phase, or both) or a bare function, which is treated as the request phase.
   * Ready-made ones — traceparent, user agent, geo, sizes — live in
   * `logixlysia/enrichers`.
   */
  enrichers?: EnricherLike[]

  /**
   * Enable automatic request ID generation and propagation.
   *
   * - `true`: Enable with defaults (`X-Request-Id` header, `crypto.randomUUID()` generator).
   * - `false` or `undefined`: Disabled (default).
   * - `RequestIdConfig` object: Enable with custom header name and/or generator.
   *
   * When enabled, the plugin will:
   * 1. Read `X-Request-Id` (or custom header) from the incoming request, honoring an upstream ID that is 1-128 characters of `A-Z a-z 0-9 . _ -`.
   * 2. Generate a new UUID when the header is absent or fails that check. A `generator` result is held to the same check and replaced with a UUID when it fails.
   * 3. Merge `{ requestId }` into the request context (appears in logs and context tree).
   * 4. Set the header on the outgoing response for client-side tracing.
   */
  requestId?: boolean | RequestIdConfig

  /**
   * Enable request-scoped logger propagation via AsyncLocalStorage.
   * When enabled, `useLogger()` returns the current request's logger anywhere in the request's async call chain.
   * The handler context's `log` is available either way.
   * @default false
   */
  useAsyncLocalStorage?: boolean
}

export interface PinoConfig {
  pino?: (PinoLoggerOptions & { prettyPrint?: PrettyPrintConfig }) | undefined
}

export interface LogixlysiaConfig
  extends
    FormattingConfig,
    OutputConfig,
    RedactionConfig,
    RequestTrackingConfig,
    PinoConfig {
  logFilter?: LogFilter
  /**
   * Head + tail sampling. Head sampling thins high-volume levels by
   * percentage; tail sampling replays what head dropped once the request turns
   * out to be interesting (an error, a slow path, a watched route).
   */
  sampling?: SamplingConfig
}

export interface Options {
  config?: LogixlysiaConfig
  /**
   * Opinionated defaults for common environments.
   * Explicit `config` fields override preset values.
   */
  preset?: LogPreset
}
