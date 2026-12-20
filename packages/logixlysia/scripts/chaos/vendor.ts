import type {
  AdapterTransport,
  BatchTransportOptions
} from '../../src/adapters/shared'
import { createAxiomTransport } from '../../src/axiom'
import { createBetterStackTransport } from '../../src/better-stack'
import { createClickHouseTransport } from '../../src/clickhouse'
import { createDatadogTransport } from '../../src/datadog'
import { createHyperDXTransport } from '../../src/hyperdx'
import type { LogLevel } from '../../src/interfaces'
import { createLokiTransport } from '../../src/loki'
import { createOtlpTransport } from '../../src/otlp'
import {
  createPostHogLogsTransport,
  createPostHogTransport
} from '../../src/posthog'
import { createSentryTransport } from '../../src/sentry'
import { tokensOf } from './payload'
import { forever, now, sleep } from './sim'
import type { Rng } from './sim'

/** One record as a sink or a vendor got it. */
export interface Seen {
  arrivedAt: number
  /** A Sentry event, which the adapter sends beside the log it came from. */
  issue?: boolean
  level: string
  text: string
  time: number
}

type Row = Record<string, unknown>
type Decode = (body: string) => Omit<Seen, 'arrivedAt'>[]

const LEVEL_NAMES: Record<string, LogLevel> = {
  debug: 'DEBUG',
  error: 'ERROR',
  info: 'INFO',
  warn: 'WARNING',
  warning: 'WARNING'
}
const levelOf = (value: unknown): string =>
  LEVEL_NAMES[String(value).toLowerCase()] ?? String(value)

const row = (
  item: Row,
  level: unknown,
  time: unknown
): ReturnType<Decode>[0] => ({
  level: levelOf(level),
  text: JSON.stringify(item),
  time: Math.round(
    typeof time === 'number' ? time : new Date(String(time)).getTime()
  )
})
const rows =
  (level: string, time: string): Decode =>
  body =>
    (JSON.parse(body) as Row[]).map(item => row(item, item[level], item[time]))

const decodeOtlp: Decode = body => {
  const { resourceLogs } = JSON.parse(body) as {
    resourceLogs: { scopeLogs: { logRecords: Row[] }[] }[]
  }
  return (resourceLogs[0]?.scopeLogs[0]?.logRecords ?? []).map(item =>
    row(
      item,
      item.severityText,
      Number(BigInt(String(item.timeUnixNano)) / 1_000_000n)
    )
  )
}

const decodeSentry: Decode = body => {
  const [, kind, payload] = body
    .split('\n')
    .map(line => JSON.parse(line) as Row)
  if (kind?.type === 'event') {
    const event = payload as Row
    return [
      {
        ...row(event, event.level, Number(event.timestamp) * 1000),
        issue: true
      }
    ]
  }
  return ((payload?.items ?? []) as Row[]).map(item =>
    row(item, item.level, Number(item.timestamp) * 1000)
  )
}

interface Kind {
  decode: Decode
  make: (key: string, options: BatchTransportOptions) => AdapterTransport
  /** The answer that says the backend stored all but `count` of a batch. */
  partial?: (count: number) => { body: string; status: number }
}

const otlpPartial = (count: number) => ({
  body: JSON.stringify({
    partialSuccess: { errorMessage: 'no', rejectedLogRecords: String(count) }
  }),
  status: 200
})

const HOST = 'http://vendor.localhost'

export const KINDS: Record<string, Kind> = {
  axiom: {
    decode: rows('level', '_time'),
    make: (apiKey, options) =>
      createAxiomTransport({ ...options, apiKey, baseUrl: HOST, dataset: 'd' }),
    partial: failed => ({ body: JSON.stringify({ failed }), status: 200 })
  },
  betterStack: {
    decode: rows('level', 'dt'),
    make: (sourceToken, options) =>
      createBetterStackTransport({ ...options, endpoint: HOST, sourceToken })
  },
  clickhouse: {
    decode: body =>
      body.split('\n').map(line => {
        const item = JSON.parse(line) as Row
        return row(item, item.level, item.timestamp)
      }),
    make: (password, options) =>
      createClickHouseTransport({ ...options, password, url: HOST })
  },
  datadog: {
    decode: rows('status', 'timestamp'),
    make: (apiKey, options) => createDatadogTransport({ ...options, apiKey })
  },
  hyperdx: {
    decode: decodeOtlp,
    make: (apiKey, options) =>
      createHyperDXTransport({ ...options, apiKey, endpoint: HOST }),
    partial: otlpPartial
  },
  loki: {
    decode: body =>
      (
        JSON.parse(body) as {
          streams: { stream: Row; values: [string, string][] }[]
        }
      ).streams.flatMap(({ stream, values }) =>
        values.map(([nanos, line]) =>
          row(
            JSON.parse(line) as Row,
            stream.level,
            Number(BigInt(nanos) / 1_000_000n)
          )
        )
      ),
    make: (password, options) =>
      createLokiTransport({ ...options, password, url: HOST }),
    partial: count => ({
      body: `${count} errors like: entry for stream '{a="b"}' has timestamp too old: x`,
      status: 400
    })
  },
  otlp: {
    decode: decodeOtlp,
    make: (key, options) =>
      createOtlpTransport({
        ...options,
        endpoint: HOST,
        headers: { 'x-key': key }
      }),
    partial: otlpPartial
  },
  posthog: {
    decode: body =>
      (JSON.parse(body) as { batch: (Row & { properties: Row })[] }).batch.map(
        item => row(item, item.properties.level, item.timestamp)
      ),
    make: (apiKey, options) =>
      createPostHogTransport({ ...options, apiKey, host: HOST })
  },
  posthogLogs: {
    decode: decodeOtlp,
    make: (apiKey, options) =>
      createPostHogLogsTransport({ ...options, apiKey, host: HOST }),
    partial: otlpPartial
  },
  sentry: {
    decode: decodeSentry,
    make: (key, options) =>
      createSentryTransport({
        ...options,
        dsn: `http://${key}@vendor.localhost/1`,
        issues: true
      })
  }
}

/** Tells one entry from another, in what was handed over and in what arrived. */
export const keyOf = (item: Seen, tokens = tokensOf(item.text)): string =>
  `${item.level} ${item.time} ${item.issue ? 'issue ' : ''}${tokens.join(' ')}`

/** More than any batch holds here. */
export const MAX_ENTRIES = 500

export type Mode = 'flaky' | 'healthy' | 'hung' | 'limited' | 'small'

interface VendorInput {
  concurrency: number
  decode: Decode
  fail: (invariant: string, detail: string) => void
  key: string
  maxEntries: number
  mode: Mode
  partial?: Kind['partial']
  /** Sentry's logs and its issues have a queue each. */
  queues: number
  retries: number
  rng: Rng
  timeout: number
}

/** The backend behind one transport: what it stored, and how it misbehaves. */
export class Vendor {
  /** When each entry first arrived. */
  readonly arrivals = new Map<string, number>()
  readonly stored: Seen[] = []
  /** Stored, with an answer the client never read: it may resend or count them lost. */
  ambiguous = 0
  mode: Mode
  /** How many more times each ambiguous entry may have been stored. */
  private readonly repeats = new Map<string, number>()
  sawSplit = false
  readonly wholeBatches: boolean
  private readonly attempts = new Map<string, number>()
  private flushes = 0
  /** When a flush, which may send through a hold, last ended. */
  private flushedAt = 0
  private heldUntil = 0
  private heldAt = 0
  private inFlight = 0
  private readonly input: VendorInput

  constructor(input: VendorInput) {
    this.input = input
    this.wholeBatches = input.maxEntries >= MAX_ENTRIES
    this.mode = input.mode
  }

  /** Uses up one of the repeats an unread answer explains. */
  mayRepeat(key: string): boolean {
    const count = this.repeats.get(key) ?? 0
    this.repeats.set(key, count - 1)
    return count > 0
  }

  flushing(change: -1 | 1): void {
    this.flushes += change
    this.flushedAt = now()
  }

  async handle(body: string, signal: AbortSignal): Promise<Response> {
    const { concurrency, decode, fail, maxEntries, queues, rng } = this.input
    const seen = decode(body).map(entry => ({ ...entry, arrivedAt: now() }))
    for (const entry of seen) {
      const id = keyOf(entry)
      this.arrivals.set(id, this.arrivals.get(id) ?? now())
    }
    if (seen.length > maxEntries) {
      fail(
        'delivery',
        `a request carried ${seen.length} of at most ${maxEntries} entries`
      )
    }
    if (this.inFlight >= concurrency * queues) {
      fail('delivery', `more than ${concurrency} requests in flight`)
    }
    if (
      concurrency * queues === 1 &&
      this.flushes === 0 &&
      now() < this.heldUntil &&
      this.flushedAt < this.heldAt
    ) {
      fail(
        'delivery',
        `sent ${this.heldUntil - now()}ms before Retry-After ran out`
      )
    }
    this.inFlight += 1
    const arrivedAt = now()
    try {
      return await this.answer(body, seen, signal, rng)
    } finally {
      this.inFlight -= 1
      if (now() - arrivedAt > this.input.timeout) {
        fail(
          'delivery',
          `a request ran ${now() - arrivedAt}ms past timeout ${this.input.timeout}`
        )
      }
    }
  }

  private countAttempt(body: string, retryable = true): void {
    const count = (this.attempts.get(body) ?? 0) + 1
    this.attempts.set(body, retryable ? count : Number.POSITIVE_INFINITY)
    if (count > this.input.retries + 1) {
      this.input.fail('delivery', 'a batch was sent again after its last try')
    }
  }

  private store(seen: Seen[], rejected = 0): void {
    this.stored.push(...seen.slice(Math.min(rejected, seen.length)))
  }

  private allowRepeats(seen: Seen[]): void {
    this.ambiguous += seen.length
    for (const entry of seen) {
      const key = keyOf(entry)
      this.repeats.set(key, (this.repeats.get(key) ?? 0) + 1)
    }
  }

  private retryAfter(seconds: number, asDate: boolean): Response {
    const ms = asDate
      ? Math.floor((now() + seconds * 1000) / 1000) * 1000 - now()
      : seconds * 1000
    if (ms > 0) {
      this.heldAt = now()
      this.heldUntil = now() + Math.min(ms, 3_600_000)
    }
    const header = asDate ? new Date(now() + ms).toUTCString() : `${seconds}`
    return new Response('slow down', {
      headers: { 'retry-after': header },
      status: 429
    })
  }

  private async answer(
    body: string,
    seen: Seen[],
    signal: AbortSignal,
    rng: Rng
  ): Promise<Response> {
    const { mode } = this
    const fault =
      mode === 'flaky' && rng.chance(0.6)
        ? rng.pick([
            'status',
            'status',
            'network',
            'hang',
            'ghost',
            'slowBody',
            'partial',
            'redirect',
            'gone'
          ])
        : mode
    await until(sleep(rng.int(1, 60)), signal)
    switch (fault) {
      case 'ghost': {
        this.countAttempt(body)
        this.store(seen)
        this.allowRepeats(seen)
        return await until(forever(), signal)
      }
      case 'gone': {
        this.countAttempt(body, false)
        return new Response('bad', { status: rng.pick([400, 401, 404]) })
      }
      case 'hang':
      case 'hung': {
        this.countAttempt(body)
        return await until(forever(), signal)
      }
      case 'limited': {
        this.countAttempt(body)
        if (rng.chance(0.5)) {
          return this.retryAfter(
            rng.pick([0, 1, 3, 20, 45, 7200]),
            rng.chance(0.4)
          )
        }
        break
      }
      case 'network': {
        this.countAttempt(body)
        throw Object.assign(new TypeError(`cannot reach ${this.input.key}`), {
          code: 'ECONNRESET'
        })
      }
      case 'partial': {
        const count = rng.int(1, seen.length + 1)
        const answer = this.input.partial?.(count)
        if (answer) {
          this.store(seen, count)
          return new Response(answer.body, { status: answer.status })
        }
        break
      }
      case 'redirect': {
        this.countAttempt(body, false)
        return new Response(null, {
          headers: { location: `http://other.localhost/${this.input.key}` },
          status: 307
        })
      }
      case 'slowBody': {
        this.countAttempt(body)
        return new Response(hangingBody(this.input.key, signal), {
          status: 503
        })
      }
      case 'small': {
        if (seen.length > 2 || seen.some(({ text }) => text.includes('huge'))) {
          this.sawSplit = true
          return new Response('too big', { status: 413 })
        }
        break
      }
      case 'status': {
        const status = rng.pick([408, 500, 502, 503])
        this.countAttempt(body)
        return new Response(`echo ${this.input.key}`, { status })
      }
      default: {
        break
      }
    }
    this.store(seen)
    return Response.json({ ok: true })
  }
}

/** What `fetch` does: the signal ends the request at any point. */
const until = async <T>(work: Promise<T>, signal: AbortSignal): Promise<T> => {
  const { promise, reject } = Promise.withResolvers<never>()
  const stop = (): void => reject(signal.reason)
  if (signal.aborted) {
    stop()
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([work, promise])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

const hangingBody = (text: string, signal: AbortSignal): ReadableStream =>
  new ReadableStream({
    start: controller => {
      controller.enqueue(new TextEncoder().encode(text))
      signal.addEventListener('abort', () => controller.error(signal.reason), {
        once: true
      })
    }
  })

const KEY = /vt\d+k/u
const vendors = new Map<string, Vendor>()

/** Replaces `fetch` with the vendors of this seed, told apart by credential. */
export const openVendors = (
  fail: (invariant: string, detail: string) => void
): Map<string, Vendor> => {
  vendors.clear()
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const { body, headers, method, redirect, signal } = init
    const sent = `${url} ${JSON.stringify(headers)} ${String(body)}`
    const vendor = vendors.get(KEY.exec(sent)?.[0] ?? '')
    if (!vendor || method !== 'POST' || new URL(url).username) {
      fail('delivery', `a malformed request went to ${url}`)
      return new Response(null, { status: 404 })
    }
    if (redirect !== 'manual' && redirect !== 'error') {
      fail(
        'redaction',
        'a redirect would carry the credentials to another host'
      )
    }
    return await vendor.handle(
      String(body),
      signal ?? new AbortController().signal
    )
  }) as typeof fetch
  return vendors
}
