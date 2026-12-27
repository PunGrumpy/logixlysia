import type { Enricher, EnricherFields } from './types/enricher'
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
// The lookaheads refuse what the spec calls invalid: version ff, version 00
// with a tail (it is 55 characters long), and an id that is all zeros.
const TRACEPARENT =
  /^(?!ff|00.{54})[\da-f]{2}-(?!0{32})(?<traceId>[\da-f]{32})-(?!0{16})(?<parentSpanId>[\da-f]{16})-(?<flags>[\da-f]{2})(?:-.+)?$/u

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
      const value = request.headers.get(header)?.trim()
      const ids = value && TRACEPARENT.exec(value)?.groups
      if (!ids) {
        return
      }

      const state = options.tracestate && request.headers.get('tracestate')
      return {
        parent_span_id: ids.parentSpanId,
        trace_flags: ids.flags,
        trace_id: ids.traceId,
        // `sampled` is the low bit of the flags byte, so an odd value is set.
        trace_sampled: Number.parseInt(ids.flags, HEX_RADIX) % 2 === 1,
        ...(state && { tracestate: cutToWord(state, MAX_TRACESTATE_LENGTH) })
      }
    }
  }
}

const MAX_USER_AGENT_LENGTH = 512

/** The first match wins. */
type Patterns = readonly [name: string, pattern: RegExp][]

/** More specific engines are listed before their base. */
const BROWSERS: Patterns = [
  ['Edge', /edg(?:a|ios)?\/(?<version>[\d.]+)/iu],
  ['Opera', /(?:opr|opios|opera)\/(?<version>[\d.]+)/iu],
  ['Samsung Internet', /samsungbrowser\/(?<version>[\d.]+)/iu],
  ['Firefox', /(?:firefox|fxios)\/(?<version>[\d.]+)/iu],
  ['Chrome', /(?:chrome|crios)\/(?<version>[\d.]+)/iu],
  ['Safari', /version\/(?<version>[\d.]+).*safari/iu]
]

const OPERATING_SYSTEMS: Patterns = [
  ['iOS', /iphone|ipad|ipod/iu],
  ['Android', /android/iu],
  ['ChromeOS', /\bcros\b/iu],
  ['Windows', /windows nt/iu],
  ['macOS', /mac os x/iu],
  ['Linux', /linux/iu]
]

const DEVICES: Patterns = [
  ['bot', /bot|crawl|spider|slurp|facebookexternalhit|preview|headless/iu],
  ['tablet', /ipad|tablet|playbook|silk|kindle/iu],
  ['mobile', /mobi|iphone|ipod|windows phone/iu],
  // Chrome on Android sends "Mobile" only on phones, so the rest are tablets.
  // Native app clients (Dalvik, custom agents) follow no such rule.
  ['tablet', /^mozilla\/.*android/iu]
]

const nameOf = (patterns: Patterns, value: string): string | undefined =>
  patterns.find(([, pattern]) => pattern.test(value))?.[0]

const browserFields = (value: string): EnricherFields => {
  for (const [browser, pattern] of BROWSERS) {
    const match = pattern.exec(value)
    if (match) {
      return { browser, browserVersion: match[1] }
    }
  }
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
    const device = nameOf(DEVICES, value) ?? 'desktop'
    const os = nameOf(OPERATING_SYSTEMS, value)

    return {
      ua: {
        bot: device === 'bot',
        ...browserFields(value),
        device,
        ...(os && { os })
      }
    }
  }
})

const GEO_STRING_MAX = 128
const GEO_RAW_HEADER_MAX = 2048
const GEO_CODE_REGEX = /^[A-Za-z0-9-]{1,10}$/u
const HIGH_BYTE = /[\u{80}-\u{FF}]/u
const ABOVE_ONE_BYTE = /[\u{100}-\u{10FFFF}]/u

/** Reads text that holds one byte per character as UTF-8, and throws when it is not. */
const decodeBytes = (binary: string): string =>
  new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(binary, char => char.codePointAt(0) ?? 0)
  )

const tryDecode = (
  decode: (value: string) => string,
  value: string
): string => {
  try {
    return decode(value)
  } catch {
    return value
  }
}

/**
 * Vercel percent-encodes a city name and Cloudflare sends it as raw UTF-8. A
 * server hands each byte of a header over as one character, so the second
 * reads `SÃ£o Paulo` until its bytes are decoded.
 */
const headerText = (value: string | null): string | undefined => {
  if (!value) {
    return
  }
  const isRaw = HIGH_BYTE.test(value) && !ABOVE_ONE_BYTE.test(value)
  const text = isRaw ? tryDecode(decodeBytes, value) : value
  return cutToWord(tryDecode(decodeURIComponent, text), GEO_STRING_MAX)
}

const headerNumber = (value: string | null): number | undefined =>
  value ? Number(value) : undefined

const geoText = (value: unknown): string | undefined =>
  typeof value === 'string' ? cutToWord(value, GEO_STRING_MAX) : undefined

const geoCode = (value: unknown): string | undefined =>
  typeof value === 'string' && GEO_CODE_REGEX.test(value) ? value : undefined

const degrees =
  (limit: number) =>
  (value: unknown): number | undefined =>
    typeof value === 'number' && Math.abs(value) <= limit ? value : undefined

/** What each field has to be, in the order a line shows them. */
const GEO_FIELDS: readonly [
  field: string,
  read: (value: unknown) => number | string | undefined
][] = [
  ['city', geoText],
  ['country', geoCode],
  ['region', geoCode],
  ['timezone', geoText],
  ['latitude', degrees(90)],
  ['longitude', degrees(180)]
]

const geoFields = (values: Record<string, unknown>): EnricherFields => {
  const geo: Record<string, unknown> = {}
  for (const [field, read] of GEO_FIELDS) {
    const value = read(values[field])
    if (value !== undefined) {
      geo[field] = value
    }
  }
  return Object.keys(geo).length > 0 ? { geo } : undefined
}

interface NetlifyGeo {
  city?: string
  country?: { code?: string }
  latitude?: number
  longitude?: number
  subdivision?: { code?: string }
  timezone?: string
}

const readNetlifyGeo = (raw: string | null): EnricherFields => {
  if (!raw || raw.length > GEO_RAW_HEADER_MAX) {
    return
  }
  try {
    const { city, country, latitude, longitude, subdivision, timezone } =
      JSON.parse(decodeBytes(atob(raw))) as NetlifyGeo
    return geoFields({
      city: city || undefined,
      country: country?.code,
      latitude,
      longitude,
      region: subdivision?.code,
      timezone: timezone || undefined
    })
  } catch {
    // Not base64, UTF-8 or a JSON object, so it is not Netlify's.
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
  request: ({ headers }) =>
    geoFields({
      city: headerText(
        headers.get('x-vercel-ip-city') || headers.get('cf-ipcity')
      ),
      country: headerText(
        headers.get('x-vercel-ip-country') || headers.get('cf-ipcountry')
      ),
      latitude: headerNumber(
        headers.get('x-vercel-ip-latitude') || headers.get('cf-iplatitude')
      ),
      longitude: headerNumber(
        headers.get('x-vercel-ip-longitude') || headers.get('cf-iplongitude')
      ),
      region: headerText(
        headers.get('x-vercel-ip-country-region') ||
          headers.get('cf-region-code') ||
          headers.get('cf-region')
      ),
      timezone: headerText(
        headers.get('x-vercel-ip-timezone') || headers.get('cf-timezone')
      )
    }) ?? readNetlifyGeo(headers.get('x-nf-geo'))
})

const sizeField = (
  field: 'requestBytes' | 'responseBytes',
  length: unknown
): EnricherFields => {
  const bytes =
    typeof length === 'string' && length !== '' ? Number(length) : length
  return typeof bytes === 'number' && Number.isFinite(bytes) && bytes >= 0
    ? { [field]: bytes }
    : undefined
}

/**
 * Records payload sizes as `requestBytes` and `responseBytes`.
 *
 * Both come from `content-length`, which is the only size the plugin can read
 * without buffering a body. A chunked or streamed response has no
 * `content-length`, so `responseBytes` is omitted rather than guessed.
 */
export const sizeEnricher = (): Enricher => ({
  request: request =>
    sizeField('requestBytes', request.headers.get('content-length')),
  response: ({ headers }) => {
    const header = Object.entries(headers).find(
      ([name]) => name.toLowerCase() === 'content-length'
    )
    return sizeField('responseBytes', header?.[1])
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
    const value =
      options[field] || variables.map(name => process.env[name]).find(Boolean)
    if (value) {
      deployment[field] = value
    }
  }
  const isEmpty = Object.keys(deployment).length === 0

  return {
    request: () => (isEmpty ? undefined : { deployment: { ...deployment } })
  }
}
