import type {
  Enricher,
  EnricherFields,
  EnricherResponseInput
} from './types/enricher'
import { cutTo } from './utils/sanitize'

export type {
  Enricher,
  EnricherFields,
  EnricherLike,
  EnricherResponseInput
} from './types/enricher'

const HEX_RADIX = 16
const MAX_TRACESTATE_LENGTH = 512

// version-trace_id-parent_id-flags, with an optional tail for versions > 00.
const TRACEPARENT =
  /^(?<version>[\da-f]{2})-(?<traceId>[\da-f]{32})-(?<parentSpanId>[\da-f]{16})-(?<flags>[\da-f]{2})(?:-.+)?$/u
const ZERO_TRACE_ID = '0'.repeat(32)
const ZERO_SPAN_ID = '0'.repeat(16)
const INVALID_VERSION = 'ff'
const CURRENT_VERSION = '00'
const VERSION_00_LENGTH =
  `${CURRENT_VERSION}-${ZERO_TRACE_ID}-${ZERO_SPAN_ID}-00`.length

/** Drops the word at the cut, because no pattern masks a part of a secret. */
const cutToWord = (text: string, length: number): string =>
  text.length > length
    ? cutTo(text, length).replace(/[\s,][^\s,]*$/u, '')
    : text

export interface TraceparentEnricherOptions {
  /**
   * Header to read the trace context from.
   * @default 'traceparent'
   */
  header?: string
  /**
   * Also record the raw `tracestate` header (truncated to 512 characters).
   * @default false
   */
  tracestate?: boolean
}

/**
 * Reads W3C trace context straight off the request headers, so logs link to
 * traces in Sentry, HyperDX, or any OTLP backend without an OpenTelemetry SDK
 * in the process.
 *
 * Use `logixlysia/otel` instead when you already run the SDK and want the ids
 * of the *active span* rather than the ids the caller propagated.
 *
 * Adds `trace_id`, `parent_span_id`, `trace_flags`, and `trace_sampled`. The
 * header's span belongs to the caller, so it is recorded as the parent: this
 * request has no span of its own unless a tracing SDK creates one.
 */
export const traceparentEnricher = (
  options: TraceparentEnricherOptions = {}
): Enricher => {
  const header = options.header ?? 'traceparent'

  return {
    request(request) {
      const raw = request.headers.get(header)
      if (!raw) {
        return
      }

      const value = raw.trim()
      const match = TRACEPARENT.exec(value)
      if (!match) {
        return
      }

      const [, version, traceId, parentSpanId, flags] = match

      if (
        version === INVALID_VERSION ||
        traceId === ZERO_TRACE_ID ||
        parentSpanId === ZERO_SPAN_ID ||
        (version === CURRENT_VERSION && value.length !== VERSION_00_LENGTH)
      ) {
        return
      }

      const fields: Record<string, unknown> = {
        parent_span_id: parentSpanId,
        trace_flags: flags,
        trace_id: traceId,
        // `sampled` is the low bit of the flags byte, so an odd value is set.
        trace_sampled: Number.parseInt(flags, HEX_RADIX) % 2 === 1
      }

      if (options.tracestate) {
        const state = request.headers.get('tracestate')
        if (state) {
          fields.tracestate = cutToWord(state, MAX_TRACESTATE_LENGTH)
        }
      }

      return fields
    }
  }
}

const BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|headless/iu
const TABLET = /ipad|tablet|playbook|silk|kindle/iu
const MOBILE = /mobi|iphone|ipod|windows phone/iu
const ANDROID_BROWSER = /^mozilla\/.*android/iu

const MAX_USER_AGENT_LENGTH = 512

/** First match wins, so more specific engines are listed before their base. */
const BROWSERS: readonly [name: string, pattern: RegExp][] = [
  ['Edge', /edg(?:a|ios)?\/(?<version>[\d.]+)/iu],
  ['Opera', /(?:opr|opios|opera)\/(?<version>[\d.]+)/iu],
  ['Samsung Internet', /samsungbrowser\/(?<version>[\d.]+)/iu],
  ['Firefox', /(?:firefox|fxios)\/(?<version>[\d.]+)/iu],
  ['Chrome', /(?:chrome|crios)\/(?<version>[\d.]+)/iu],
  ['Safari', /version\/(?<version>[\d.]+).*safari/iu]
]

const OPERATING_SYSTEMS: readonly [name: string, pattern: RegExp][] = [
  ['iOS', /iphone|ipad|ipod/iu],
  ['Android', /android/iu],
  ['ChromeOS', /\bcros\b/iu],
  ['Windows', /windows nt/iu],
  ['macOS', /mac os x/iu],
  ['Linux', /linux/iu]
]

const matchName = (
  candidates: readonly [string, RegExp][],
  value: string
): { name: string; version?: string } | undefined => {
  for (const [name, pattern] of candidates) {
    const match = pattern.exec(value)
    if (match) {
      return { name, version: match[1] }
    }
  }
}

const resolveDevice = (value: string, bot: boolean): string => {
  if (bot) {
    return 'bot'
  }
  if (TABLET.test(value)) {
    return 'tablet'
  }
  if (MOBILE.test(value)) {
    return 'mobile'
  }
  // Chrome on Android sends "Mobile" only on phones, so the rest are tablets.
  // Native app clients (Dalvik, custom agents) follow no such rule.
  if (ANDROID_BROWSER.test(value)) {
    return 'tablet'
  }
  return 'desktop'
}

/**
 * Turns the `user-agent` header into queryable fields under `ua`: `browser`,
 * `browserVersion`, `os`, `device` (`desktop` | `mobile` | `tablet` | `bot`),
 * and `bot`.
 *
 * Deliberately a heuristic — user agents are not a parseable grammar. It is
 * built for grouping traffic in a dashboard, not for making access decisions.
 */
export const userAgentEnricher = (): Enricher => ({
  request(request) {
    const raw = request.headers.get('user-agent')
    if (!raw) {
      return
    }

    const value = raw.slice(0, MAX_USER_AGENT_LENGTH)

    const bot = BOT.test(value)
    const browser = matchName(BROWSERS, value)
    const os = matchName(OPERATING_SYSTEMS, value)

    return {
      ua: {
        bot,
        ...(browser ? { browser: browser.name } : {}),
        ...(browser?.version ? { browserVersion: browser.version } : {}),
        device: resolveDevice(value, bot),
        ...(os ? { os: os.name } : {})
      }
    }
  }
})

const GEO_HEADERS: readonly [field: string, headers: readonly string[]][] = [
  ['city', ['x-vercel-ip-city', 'cf-ipcity']],
  ['country', ['x-vercel-ip-country', 'cf-ipcountry']],
  ['region', ['x-vercel-ip-country-region', 'cf-region-code', 'cf-region']],
  ['timezone', ['x-vercel-ip-timezone', 'cf-timezone']]
]

const GEO_NUMERIC_HEADERS: readonly [
  field: string,
  headers: readonly string[],
  range: readonly [number, number]
][] = [
  ['latitude', ['x-vercel-ip-latitude', 'cf-iplatitude'], [-90, 90]],
  ['longitude', ['x-vercel-ip-longitude', 'cf-iplongitude'], [-180, 180]]
]

const NETLIFY_GEO_HEADER = 'x-nf-geo'
const GEO_STRING_MAX = 128
const GEO_RAW_HEADER_MAX = 2048
const GEO_CODE_REGEX = /^[A-Za-z0-9-]{1,10}$/u

const firstHeader = (
  request: Request,
  headers: readonly string[]
): string | undefined => {
  for (const header of headers) {
    const value = request.headers.get(header)
    if (value) {
      return value
    }
  }
}

const HIGH_BYTE = /[\u{80}-\u{FF}]/u
const ABOVE_ONE_BYTE = /[\u{100}-\u{10FFFF}]/u

/**
 * A server hands each byte of a header over as one character, so a value sent
 * as raw UTF-8 reads `SÃ£o Paulo` until its bytes are decoded.
 */
const decodeRawUtf8 = (value: string): string => {
  if (!HIGH_BYTE.test(value) || ABOVE_ONE_BYTE.test(value)) {
    return value
  }
  try {
    const bytes = Uint8Array.from(value, char => char.codePointAt(0) ?? 0)
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return value
  }
}

const decodePercent = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Cloudflare sends city names as raw UTF-8 and Vercel percent-encodes them. */
const decodeHeaderValue = (value: string): string =>
  cutToWord(decodePercent(decodeRawUtf8(value)), GEO_STRING_MAX)

const isInRange = (value: number, min: number, max: number): boolean =>
  value >= min && value <= max

interface NetlifyGeo {
  city?: string
  country?: { code?: string }
  latitude?: number
  longitude?: number
  subdivision?: { code?: string }
  timezone?: string
}

const geoText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0
    ? cutToWord(value, GEO_STRING_MAX)
    : undefined

const geoCode = (value: unknown): string | undefined =>
  typeof value === 'string' && GEO_CODE_REGEX.test(value) ? value : undefined

const readNetlifyGeo = (
  request: Request
): Record<string, unknown> | undefined => {
  const raw = request.headers.get(NETLIFY_GEO_HEADER)
  if (!raw || raw.length > GEO_RAW_HEADER_MAX) {
    return
  }

  let parsed: unknown
  try {
    const bytes = Uint8Array.from(atob(raw), char => char.codePointAt(0) ?? 0)
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return
  }

  if (parsed === null || typeof parsed !== 'object') {
    return
  }

  const data = parsed as NetlifyGeo
  const geo: Record<string, unknown> = {}
  const city = geoText(data.city)
  if (city !== undefined) {
    geo.city = city
  }
  const country = geoCode(data.country?.code)
  if (country !== undefined) {
    geo.country = country
  }
  const region = geoCode(data.subdivision?.code)
  if (region !== undefined) {
    geo.region = region
  }
  const timezone = geoText(data.timezone)
  if (timezone !== undefined) {
    geo.timezone = timezone
  }
  if (typeof data.latitude === 'number' && isInRange(data.latitude, -90, 90)) {
    geo.latitude = data.latitude
  }
  if (
    typeof data.longitude === 'number' &&
    isInRange(data.longitude, -180, 180)
  ) {
    geo.longitude = data.longitude
  }

  return Object.keys(geo).length > 0 ? geo : undefined
}

const GEO_CODE_FIELDS = new Set(['country', 'region'])

const readGeoStringFields = (
  request: Request,
  geo: Record<string, unknown>
): void => {
  for (const [field, headers] of GEO_HEADERS) {
    const value = firstHeader(request, headers)
    if (!value) {
      continue
    }
    const decoded = decodeHeaderValue(value)
    if (!GEO_CODE_FIELDS.has(field) || GEO_CODE_REGEX.test(decoded)) {
      geo[field] = decoded
    }
  }
}

const readGeoNumericFields = (
  request: Request,
  geo: Record<string, unknown>
): void => {
  for (const [field, headers, [min, max]] of GEO_NUMERIC_HEADERS) {
    const value = firstHeader(request, headers)
    const parsed = value === undefined ? Number.NaN : Number(value)
    if (Number.isFinite(parsed) && isInRange(parsed, min, max)) {
      geo[field] = parsed
    }
  }
}

/**
 * Reads the geo headers the edge already attached — Vercel, Cloudflare, or
 * Netlify — into `geo.city`, `geo.country`, `geo.region`, `geo.timezone`,
 * `geo.latitude`, and `geo.longitude`.
 *
 * Nothing is derived from the IP address itself, so behind a platform that
 * does not set these headers the enricher simply adds nothing.
 *
 * These headers are client-settable unless an edge in front of the app
 * overwrites them on every request — trust the values only behind such an
 * edge.
 */
export const geoEnricher = (): Enricher => ({
  request(request) {
    const geo: Record<string, unknown> = {}

    readGeoStringFields(request, geo)
    readGeoNumericFields(request, geo)

    if (Object.keys(geo).length > 0) {
      return { geo }
    }

    const netlify = readNetlifyGeo(request)
    return netlify ? { geo: netlify } : undefined
  }
})

const readContentLength = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value
  }
  if (typeof value !== 'string' || value.length === 0) {
    return
  }
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

const findHeader = (
  headers: Record<string, unknown>,
  name: string
): unknown => {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) {
      return value
    }
  }
}

/**
 * Records payload sizes as `requestBytes` and `responseBytes`.
 *
 * Both come from `content-length`, which is the only size the plugin can read
 * without buffering a body. A chunked or streamed response has no
 * `content-length`, so `responseBytes` is omitted rather than guessed.
 */
export const sizeEnricher = (): Enricher => ({
  request(request): EnricherFields {
    const bytes = readContentLength(request.headers.get('content-length'))
    return bytes === undefined ? undefined : { requestBytes: bytes }
  },
  response(input: EnricherResponseInput): EnricherFields {
    const bytes = readContentLength(findHeader(input.headers, 'content-length'))
    return bytes === undefined ? undefined : { responseBytes: bytes }
  }
})

export interface DeploymentEnricherOptions {
  /**
   * Commit the running build was made from. Falls back to `COMMIT_SHA`,
   * `GITHUB_SHA`, `VERCEL_GIT_COMMIT_SHA`, `CF_PAGES_COMMIT_SHA`,
   * `RAILWAY_GIT_COMMIT_SHA`, then `RENDER_GIT_COMMIT`.
   */
  commit?: string
  /** Deployment environment. Falls back to `NODE_ENV`. */
  environment?: string
  /**
   * Region the process runs in. Falls back to `VERCEL_REGION`, `AWS_REGION`,
   * `FLY_REGION`, then `RAILWAY_REPLICA_REGION`.
   */
  region?: string
  /** Version of the application. Falls back to `APP_VERSION`. */
  version?: string
}

type DeploymentField = keyof DeploymentEnricherOptions

const DEPLOYMENT_VARIABLES: readonly [
  field: DeploymentField,
  variables: readonly string[]
][] = [
  [
    'commit',
    [
      'COMMIT_SHA',
      'GITHUB_SHA',
      'VERCEL_GIT_COMMIT_SHA',
      'CF_PAGES_COMMIT_SHA',
      'RAILWAY_GIT_COMMIT_SHA',
      'RENDER_GIT_COMMIT'
    ]
  ],
  ['environment', ['NODE_ENV']],
  [
    'region',
    ['VERCEL_REGION', 'AWS_REGION', 'FLY_REGION', 'RAILWAY_REPLICA_REGION']
  ],
  ['version', ['APP_VERSION']]
]

const firstEnv = (variables: readonly string[]): string | undefined => {
  for (const variable of variables) {
    const value = process.env[variable]
    if (value) {
      return value
    }
  }
}

/**
 * Says which deploy served a request: adds a `deployment` object with
 * `environment`, `version`, `commit`, and `region`, leaving out whatever is
 * unknown.
 *
 * Each value comes from its option, or else from the environment variables
 * the common platforms set. They are read once, when the enricher is created,
 * so a variable changed later is not picked up.
 *
 * It has a request phase only, so a line logged outside a request does not
 * carry these fields.
 */
export const deploymentEnricher = (
  options: DeploymentEnricherOptions = {}
): Enricher => {
  const deployment: Partial<Record<DeploymentField, string>> = {}
  for (const [field, variables] of DEPLOYMENT_VARIABLES) {
    const value = options[field] || firstEnv(variables)
    if (value) {
      deployment[field] = value
    }
  }
  const isEmpty = Object.keys(deployment).length === 0

  return {
    request(): EnricherFields {
      return isEmpty ? undefined : { deployment: { ...deployment } }
    }
  }
}
