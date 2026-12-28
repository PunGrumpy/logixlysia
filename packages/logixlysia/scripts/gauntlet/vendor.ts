import { createAxiomTransport } from '../../src/axiom'
import { createBetterStackTransport } from '../../src/better-stack'
import { createClickHouseTransport } from '../../src/clickhouse'
import { createDatadogTransport } from '../../src/datadog'
import { createHttpTransport } from '../../src/http'
import { createHyperDXTransport } from '../../src/hyperdx'
import type { LogLevel, Transport } from '../../src/interfaces'
import { createLokiTransport } from '../../src/loki'
import { createOtlpTransport } from '../../src/otlp'
import { createPostHogTransport } from '../../src/posthog'
import { createSentryTransport } from '../../src/sentry'
import { happens, mono, picks, Rng } from './sim'

type Row = Record<string, unknown>

/** In an endpoint URL and in a vendor's error body: no hook may see either. */
export const URL_SECRET = 'cnryendpoint'

const MAX_RETRY_DELAY_MS = 30_000
const MAX_HOLD_MS = 3_600_000

const rowsAt = (body: string, ...path: (number | string)[]): unknown[] => {
  let value: unknown = JSON.parse(body)
  for (const key of path) {
    value = (value as Row)[key]
  }
  return value as unknown[]
}
const linesOf = (body: string): unknown[] =>
  body
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line) as unknown)
const otlpRows = (body: string): unknown[] =>
  rowsAt(body, 'resourceLogs', 0, 'scopeLogs', 0, 'logRecords')

interface Kind {
  make: (options: Row) => Transport
  /** Answers that say part of a batch was refused, and how many entries. */
  partial?: (count: number) => { body: string; status: number }
  rows: (body: string) => unknown[]
}

const otlpPartial = (count: number): { body: string; status: number } => ({
  body: JSON.stringify({ partialSuccess: { rejectedLogRecords: count } }),
  status: 200
})

export const KINDS: Record<string, Kind> = {
  axiom: {
    make: options =>
      createAxiomTransport({ apiKey: 'k', dataset: 'd', ...options }),
    partial: count => ({
      body: JSON.stringify({ failed: count, failures: [{ error: 'bad' }] }),
      status: 200
    }),
    rows: rowsAt
  },
  betterstack: {
    make: options =>
      createBetterStackTransport({ sourceToken: 'k', ...options }),
    rows: rowsAt
  },
  clickhouse: {
    make: options =>
      createClickHouseTransport({ url: 'https://clickhouse.test', ...options }),
    rows: linesOf
  },
  datadog: {
    make: options => createDatadogTransport({ apiKey: 'k', ...options }),
    rows: rowsAt
  },
  custom: {
    make: options =>
      createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: { 'content-type': 'application/json' },
        name: 'custom',
        options,
        url: `https://u:${URL_SECRET}@custom.test/in?key=${URL_SECRET}`
      }),
    rows: rowsAt
  },
  hyperdx: {
    make: options =>
      createHyperDXTransport({
        apiKey: 'k',
        endpoint: 'https://hyperdx.test',
        ...options
      }),
    partial: otlpPartial,
    rows: otlpRows
  },
  loki: {
    make: options =>
      createLokiTransport({ url: 'https://loki.test', ...options }),
    partial: count => ({
      body: `${count} errors like: entry for stream '{a="b"}' has timestamp too old: 1`,
      status: 400
    }),
    rows: body =>
      rowsAt(body, 'streams').flatMap(
        stream => (stream as { values: unknown[] }).values
      )
  },
  otlp: {
    make: options =>
      createOtlpTransport({ endpoint: 'https://otlp.test', ...options }),
    partial: otlpPartial,
    rows: otlpRows
  },
  posthog: {
    make: options =>
      createPostHogTransport({
        apiKey: 'k',
        host: 'https://posthog.test',
        ...options
      }),
    rows: body => rowsAt(body, 'batch')
  },
  sentry: {
    make: options =>
      createSentryTransport({
        dsn: 'https://k@sentry.test/1',
        issues: true,
        ...options
      }),
    rows: body => {
      const [, head, item] = linesOf(body) as [Row, Row, Row]
      return head.type === 'event' ? [] : (item.items as unknown[])
    }
  }
}

export const MOODS = [
  'healthy',
  'flaky',
  'throttled',
  'hung',
  'down',
  'small',
  'moved',
  'partial'
] as const
export type Mood = (typeof MOODS)[number]

interface Answer {
  body?: string
  headers?: Record<string, string>
  /** Rows of a partial success that it did not take. */
  refused?: number
  status: number | 'hang' | 'reset'
  /** Whether the vendor kept the batch, whatever it then answers. */
  stores: boolean
}

export interface VendorOptions {
  flushIntervalMs: number
  maxBatchSize: number
  maxConcurrentRequests: number
  maxEntriesPerRequest: number
  maxPendingBatches: number
  minLevel?: LogLevel
  retries: number
  timeout: number
}

type Report = (invariant: string, detail: string) => void

export interface Vendor {
  /** Entries by key: how often stored, acknowledged and left in doubt. */
  acked: Map<string, number>
  /** The scheduler's step at which each entry first arrived. */
  arrived: Map<string, number>
  /** Times a batch was sent on although a hold was on is judged by this. */
  callers: number
  dropped: Record<string, number>
  /** Entries of requests that failed, by key. */
  failed: Set<string>
  /** Each drop for want of room: its step, and how many lines there were. */
  fulls: { logged: number; step: number }[]
  kind: string
  mood: Mood
  /** Requests with no end yet, by the order they were sent. */
  open: Set<number>
  options: VendorOptions
  /** How many lines the app that uses it has logged. */
  logged: () => number
  /** Entries whose request was answered with a redirect, which is final. */
  redirected: string[]
  rejected: number
  sawSplit: boolean
  sent: number
  stored: Map<string, number>
  texts: string[]
  transport: Transport
  unsure: Map<string, number>
}

const bump = (counts: Map<string, number>, key: string): void => {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

const answerFor = (vendor: Vendor, rng: Rng, count: number): Answer => {
  const { mood } = vendor
  if (mood === 'flaky' && rng.chance(0.7)) {
    return rng.pick<Answer>([
      { status: 500, stores: rng.chance(0.3) },
      { status: 503, stores: false },
      { status: 'reset', stores: rng.chance(0.5) },
      { headers: { 'retry-after': '2' }, status: 503, stores: false }
    ])
  }
  if (mood === 'throttled' && rng.chance(0.8)) {
    const wait = rng.pick([1, 20, 45, 300, 7200])
    const date = new Date(Date.now() + wait * 1000).toUTCString()
    return {
      headers: { 'retry-after': rng.chance(0.2) ? date : String(wait) },
      status: rng.pick([429, 503]),
      stores: false
    }
  }
  if (mood === 'hung' && rng.chance(0.7)) {
    return { status: 'hang', stores: rng.chance(0.3) }
  }
  if (mood === 'down') {
    return { status: 'reset', stores: false }
  }
  if (mood === 'moved') {
    return {
      headers: { location: 'https://elsewhere.test/' },
      status: rng.pick([302, 307]),
      stores: false
    }
  }
  if (mood === 'small' && count > 2) {
    vendor.sawSplit = true
    return { status: 413, stores: false }
  }
  return { body: '{}', status: 200, stores: true }
}

const vendors = new Map<string, Vendor>()

export const resetVendors = (): void => vendors.clear()

interface Arrival {
  body: string
  keys: string[]
  signal: AbortSignal | undefined
}

/** What the vendor does with a request that reached it. */
const accept = (vendor: Vendor, rng: Rng, { body, keys }: Arrival): Answer => {
  const drawn = answerFor(vendor, rng, keys.length)
  const partial = KINDS[vendor.kind]?.partial
  vendor.texts.push(body)
  const refused =
    vendor.mood === 'partial' && partial && keys.length > 1
      ? rng.int(1, keys.length - 1)
      : 0
  const answer =
    refused > 0 && partial
      ? { ...partial(refused), refused, stores: true }
      : drawn
  if (answer.stores) {
    for (const key of keys) {
      bump(vendor.stored, key)
    }
  }
  return answer
}

const respond = (
  vendor: Vendor,
  { body, headers, refused, status }: Answer
): Response => {
  if (typeof status !== 'number') {
    throw Object.assign(new TypeError(`fetch failed ${URL_SECRET}`), {
      code: 'ECONNRESET'
    })
  }
  vendor.rejected += refused ?? 0
  const isRedirect = status >= 300 && status < 400
  return new Response(isRedirect ? null : (body ?? `refused, ${URL_SECRET}`), {
    headers,
    status
  })
}

const checkHold = (report: Report, vendor: Vendor, keys: string[]): void => {
  const early = holdOf(vendor).heldUntil - mono()
  const isNew = keys.length > 0 && keys.every(key => !vendor.failed.has(key))
  if (early > 0 && vendor.callers === 0 && isNew) {
    report(
      'retry-hold',
      `${vendor.kind}: sent ${keys[0]} ${early}ms before the Retry-After it was given ends`
    )
  }
}

/** The vendor's own view of one request, from its arrival to its answer. */
const serve = async (
  vendor: Vendor,
  rng: Rng,
  arrival: Arrival
): Promise<Response> => {
  const { keys, signal } = arrival
  const { holds } = holdOf(vendor)
  const id = vendor.sent
  vendor.sent += 1
  vendor.open.add(id)
  let answer: Answer | undefined
  const lose = (): void => {
    for (const key of keys) {
      vendor.failed.add(key)
      if (answer?.stores) {
        bump(vendor.unsure, key)
      }
    }
  }
  const { promise: aborted, reject }: PromiseWithResolvers<never> =
    Promise.withResolvers()
  const onAbort = (): void => reject(signal?.reason)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    signal?.throwIfAborted()
    await Promise.race([happens(), aborted])
    answer = accept(vendor, rng, arrival)
    if (answer.status === 'hang') {
      await aborted
    }
    await Promise.race([happens(), aborted])
    const response = respond(vendor, answer)
    if (answer.refused || response.ok) {
      for (const key of keys) {
        bump(vendor.acked, key)
      }
      const hold = holdOf(vendor)
      if (hold.holds === holds) {
        hold.heldUntil = 0
      }
    } else {
      lose()
      noteHold(vendor, answer, keys)
      if (response.status >= 300 && response.status < 400) {
        vendor.redirected.push(...keys)
      }
    }
    return response
  } catch (error) {
    lose()
    throw error
  } finally {
    vendor.open.delete(id)
    signal?.removeEventListener('abort', onAbort)
  }
}

interface Hold {
  heldUntil: number
  holds: number
}
const holdsByVendor = new WeakMap<Vendor, Hold>()
const holdOf = (vendor: Vendor): Hold => {
  let hold = holdsByVendor.get(vendor)
  if (!hold) {
    hold = { heldUntil: 0, holds: 0 }
    holdsByVendor.set(vendor, hold)
  }
  return hold
}

/** A Retry-After holds the queue when it ends a batch: too long, or the last try. */
const noteHold = (vendor: Vendor, answer: Answer, keys: string[]): void => {
  const header = answer.headers?.['retry-after']
  if (header === undefined || keys.length === 0) {
    return
  }
  const ms = /^\d+$/u.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - Date.now()
  if (ms > MAX_RETRY_DELAY_MS) {
    const hold = holdOf(vendor)
    hold.holds += 1
    // The slack covers a date header, which has no milliseconds.
    const until = mono() + Math.min(ms, MAX_HOLD_MS) - 1000
    hold.heldUntil = Math.max(hold.heldUntil, until)
  }
}

export const installFetch = (
  report: Report,
  keyOf: (text: string) => string
): void => {
  const fake = (input: unknown, init?: RequestInit): Promise<Response> => {
    const { host } = new URL(String(input))
    const vendor = [...vendors.values()].find(({ kind }) =>
      host.replaceAll('-', '').includes(kind)
    )
    if (!vendor) {
      report('response', `a request went to ${host}, which is no vendor`)
      return Promise.reject(new Error('no such host'))
    }
    const body = String(init?.body)
    const rows = KINDS[vendor.kind]?.rows(body) ?? []
    const keys = rows.map(row => keyOf(JSON.stringify(row)))
    checkHold(report, vendor, keys)
    for (const key of keys) {
      vendor.arrived.set(key, vendor.arrived.get(key) ?? picks())
    }
    const again = keys.find(key => vendor.redirected.includes(key))
    if (again) {
      report('redirect', `${vendor.kind}: sent ${again} again after a redirect`)
    }
    return serve(vendor, rngs.get(vendor) as Rng, {
      body,
      keys,
      signal: init?.signal ?? undefined
    })
  }
  Object.assign(globalThis, { fetch: fake })
}

const rngs = new WeakMap<Vendor, Rng>()

export const makeVendor = (
  kind: string,
  options: VendorOptions,
  seed: number,
  hooks: {
    onDropped?: () => unknown
    onError?: (error: unknown) => unknown
  }
): Vendor => {
  const vendor: Omit<Vendor, 'transport'> = {
    acked: new Map(),
    arrived: new Map(),
    callers: 0,
    dropped: {},
    failed: new Set(),
    fulls: [],
    kind,
    logged: () => 0,
    mood: 'healthy',
    open: new Set(),
    options,
    redirected: [],
    rejected: 0,
    sawSplit: false,
    sent: 0,
    stored: new Map(),
    texts: [],
    unsure: new Map()
  }
  const transport = KINDS[kind]?.make({
    ...options,
    onDropped: ({ count, reason }: { count: number; reason: string }) => {
      if (reason === 'queue-full') {
        vendor.fulls.push({ logged: vendor.logged(), step: picks() })
      }
      vendor.dropped[reason] = (vendor.dropped[reason] ?? 0) + count
      return hooks.onDropped?.()
    },
    onError: hooks.onError
  }) as Transport
  const made = Object.assign(vendor, { transport })
  vendors.set(kind, made)
  rngs.set(made, new Rng(seed))
  return made
}
