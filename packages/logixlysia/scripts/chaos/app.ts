import { Elysia, t } from 'elysia'
import type { AdapterTransport } from '../../src/adapters/shared'
import { withRedaction } from '../../src/desertant'
import {
  geoEnricher,
  sizeEnricher,
  traceparentEnricher,
  userAgentEnricher
} from '../../src/enrichers'
import { logixlysia } from '../../src/index'
import type { LogLevel, Options, Transport } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import { describe, token, tokensOf } from './payload'
import { forever, ignore, inOrder, now, sleep } from './sim'
import type { Rng } from './sim'
import { KINDS, MAX_ENTRIES, Vendor } from './vendor'
import type { Mode, Seen } from './vendor'

export type Fail = (invariant: string, detail: string) => void

/** A request, a job or a socket: whatever lines share a context. */
export interface Scope {
  buffered: number
  /** Tokens merged into its context so far. */
  context: Set<string>
  /** Its path is excluded, so it writes nothing. */
  hidden: boolean
  /** What it is, for a failure's detail. */
  label: string
  rescued: boolean
  /** The token its request id is, once known. */
  rid?: string
  start: number
}

/** One line the app must write, as it stood when it was logged. */
export interface Line {
  /** A body the client left is closed when its source is, some time around `time`. */
  about?: boolean
  /** Held back by sampling, and shown only if its request is rescued. */
  held: boolean
  level: LogLevel
  scope: Scope
  /** Its place among all lines, for one whose moment is known exactly. */
  seq?: number
  status?: number
  time: number
  tokens: string[]
}

/** A line as a sink got it. */
export interface Got extends Seen {
  durationMs?: number
  status?: number
}

interface Sink {
  got: Got[]
  minLevel?: LogLevel
  name: string
}

/** A batching transport, what was handed to it and what it said it lost. */
export interface Feed extends Sink {
  dropped: number
  dropReasons: Set<string>
  /** Logs once more the next time it is told of a loss. */
  echoes: boolean
  /** For each entry a full queue lost: when, and how many it had been handed. */
  full: { at: number; handed: number }[]
  /** The model in front has a queue of its own, which drops what comes last. */
  redactsFirst: boolean
  /** Lines its own `onDropped` logged after a failed send. No call counts one that is lost. */
  riskyEchoes: number
  /** Lines its own `onDropped` logged to a full or closed queue, which no call counts. */
  unheard: number
  vendor: Vendor
}

export interface AppModel {
  config: NonNullable<Options['config']>
  /** How many flushes ran into their deadline. */
  deadlines: number
  errors: { error: unknown; sink: string }[]
  feeds: Feed[]
  hasStuckTransport: boolean
  late: { before: () => number; delivered: () => number }[]
  lines: Line[]
  minting?: Scope
  name: string
  options: Options
  /** `withRedaction` reads a record after it was logged, a known limit. */
  readsLate: boolean
  plugin: ReturnType<typeof logixlysia>
  root: Elysia
  scopes: Map<Request, Scope>
  sinks: Sink[]
  /** How long each flush handed to `waitUntil` ran, and whether it rejected. */
  waits: { ms?: number; rejected?: boolean }[]
}

export interface Shape {
  aot: boolean
  /** Mounted inside `group()`, which leaves the plugin only its hooks. */
  grouped: boolean
  mapsErrors: boolean
}

export type Handler = (context: {
  log?: unknown
  request: Request
  set: { status?: number | string }
  store: unknown
}) => unknown

/** The same routes with and without the plugin, so responses can be compared. */
export const mountRoutes = (
  app: Elysia,
  handler: Handler,
  shape: Shape,
  plugin?: AppModel['plugin']
): Elysia => {
  const routes = (target: Elysia): Elysia =>
    target
      .all('/r/:q', handler as never)
      // Elysia awaits a handler whose source returns a call, and not this one.
      .all('/sync/:q', () => 'ok')
      .all('/skip/:q', handler as never)
      .all('/quiet/:q', handler as never)
      .all('/keep/:q', handler as never)
      .post('/v/:q', handler as never, {
        body: t.Object({ age: t.Number(), password: t.String() })
      }) as unknown as Elysia
  if (shape.grouped) {
    return app.group('', group =>
      routes(plugin ? (group.use(plugin) as never) : (group as never))
    ) as never
  }
  if (plugin) {
    app.use(plugin)
  }
  if (shape.mapsErrors) {
    app.onError(({ code, set }) => {
      if (code === 'UNKNOWN') {
        set.status = 418
        return 'mapped'
      }
    })
  }
  return routes(app)
}

const FORMAT =
  '{service} {now} {level} ~{duration}~ {method} {pathname} ={status}= {message} {context}'

interface SharedModule {
  createHttpTransport: typeof import('../../src/adapters/shared').createHttpTransport
}

interface Parts {
  app: AppModel
  fail: Fail
  rng: Rng
  vendors: Map<string, Vendor>
}

const record = (
  sink: Sink,
  level: string,
  message: string,
  meta: Record<string, unknown> | undefined,
  time: Date
): void => {
  sink.got.push({
    arrivedAt: now(),
    durationMs: meta?.durationMs as number,
    level,
    status: meta?.status as number,
    text: describe({ ...meta, message }),
    time: time.getTime()
  })
}

/** A backend that answers late, so a record is delivered some time after `log()`. */
const lateTransport = (app: AppModel, rng: Rng): Transport => {
  let handed = 0
  let sent = 0
  let buffered = 0
  let sending = Promise.resolve()
  app.late.push({ before: () => handed, delivered: () => sent })
  return {
    flush: async () => {
      const taking = buffered
      buffered = 0
      const before = sending
      const send = async (): Promise<void> => {
        await before
        await sleep(rng.int(1, 20))
        sent += taking
      }
      sending = send()
      await sending
    },
    log: async () => {
      handed += 1
      await sleep(rng.int(1, 200))
      buffered += 1
    }
  }
}

const faultyTransport = (app: AppModel, rng: Rng): Transport => {
  const kind = rng.pick(['throw', 'reject', 'stuck', 'mutate', 'late'])
  if (kind === 'late') {
    return lateTransport(app, rng)
  }
  app.hasStuckTransport ||= kind === 'stuck'
  return {
    flush: () => {
      if (kind === 'throw') {
        throw new Error('flush failed')
      }
    },
    log: (_level, _message, _meta, details) => {
      if (kind === 'throw') {
        throw new Error('transport threw')
      }
      if (kind === 'reject') {
        return Promise.reject(new Error('transport rejected'))
      }
      if (kind === 'stuck') {
        return forever()
      }
      details?.time.setTime(0)
    }
  }
}

/** Records what the plugin hands over, then passes it on. */
const tap = (sink: Sink, transport: Transport, vendor?: Vendor): Transport => {
  const explicit = async (work: () => unknown): Promise<void> => {
    vendor?.flushing(1)
    try {
      await work()
    } finally {
      vendor?.flushing(-1)
    }
  }
  return {
    close: options => explicit(() => transport.close?.(options)),
    flush: options => explicit(() => transport.flush?.(options)),
    log: (level, message, meta, details) => {
      record(sink, level, message, meta, details?.time ?? new Date())
      const error = meta?.error as { status?: number } | undefined
      const status = (meta?.status ?? error?.status) as number | undefined
      if (
        sink.name === 'sentry' &&
        level === 'ERROR' &&
        typeof error === 'object' &&
        (status === undefined || status >= 500)
      ) {
        const last = sink.got.at(-1) as Got
        sink.got.push({ ...last, issue: true })
      }
      // The caller's Date is the caller's: it may change once this returns.
      const given = details && { time: new Date(details.time) }
      const result = transport.log(level, message, meta, given)
      given?.time.setTime(0)
      return result
    },
    minLevel: transport.minLevel
  }
}

/** Logs from inside `onDropped`. The send it may start fails on its own. */
const echo = async (transport: Transport | undefined): Promise<void> => {
  try {
    const time = new Date()
    await transport?.log('ERROR', `lost some ${token('m')}`, {}, { time })
  } catch {
    // Reported by the transport.
  }
}

const addFeed = (
  { app, fail, rng, vendors }: Parts,
  fresh: SharedModule | undefined
): Transport => {
  const name = fresh ? 'fresh' : rng.pick(Object.keys(KINDS))
  const kind = KINDS[fresh ? 'betterStack' : name]
  const key = `vt${vendors.size + 1}k`
  const mode = rng.pick<Mode>([
    'healthy',
    'healthy',
    'flaky',
    'flaky',
    'hung',
    'limited',
    'small'
  ])
  const options = {
    flushIntervalMs: rng.pick([0, 50, 2000]),
    maxBatchSize: rng.pick([1, 3, 20]),
    maxConcurrentRequests: rng.pick([1, 1, 3]),
    maxEntriesPerRequest: rng.pick([1, 4, MAX_ENTRIES]),
    maxPendingBatches: rng.pick([1, 4, 32]),
    minLevel: rng.pick<LogLevel | undefined>([undefined, undefined, 'WARNING']),
    retries: rng.int(0, 3),
    timeout: rng.pick([200, 5000])
  }
  const vendor = new Vendor({
    concurrency: options.maxConcurrentRequests,
    decode: kind.decode,
    fail: (invariant, detail) => fail(invariant, `${name}: ${detail}`),
    key,
    maxEntries: options.maxEntriesPerRequest,
    mode,
    partial: kind.partial,
    queues: name === 'sentry' ? 2 : 1,
    retries: options.retries,
    rng,
    timeout: options.timeout
  })
  vendors.set(key, vendor)
  const feed: Feed = {
    dropReasons: new Set(),
    dropped: 0,
    echoes: fresh !== undefined && rng.chance(0.5),
    full: [],
    redactsFirst: false,
    got: [],
    minLevel: options.minLevel,
    name,
    riskyEchoes: 0,
    unheard: 0,
    vendor
  }
  const own: { tapped?: Transport } = {}
  const onDropped = ({
    count,
    reason
  }: {
    count: number
    reason: string
  }): void => {
    feed.dropped += count
    feed.dropReasons.add(reason)
    if (reason === 'queue-full') {
      feed.full.push({ at: now(), handed: feed.got.length })
    }
    const refuses = reason !== 'send-failed'
    // After a failed send there may be room again. When that cannot be told
    // from here, the next loss is echoed instead.
    const held =
      feed.got.length - feed.dropped - vendor.stored.length + vendor.ambiguous
    const room = options.maxBatchSize * options.maxPendingBatches
    if (feed.echoes && (refuses || held < room)) {
      feed.echoes = false
      feed[refuses ? 'unheard' : 'riskyEchoes'] += 1
      echo(own.tapped)
    }
    if (rng.chance(0.2)) {
      throw new Error('onDropped failed')
    }
  }
  const all = {
    ...options,
    onDropped,
    onError: (error: unknown) => app.errors.push({ error, sink: 'adapter' })
  }
  const made: AdapterTransport = fresh
    ? fresh.createHttpTransport({
        body: entries =>
          JSON.stringify(
            entries.map(({ level, message, meta, timestamp }) => ({
              ...meta,
              dt: timestamp,
              level,
              message
            }))
          ),
        headers: { authorization: key },
        name: 'Fresh',
        options: all,
        url: 'http://vendor.localhost'
      })
    : kind.make(key, all)
  // A record it loses is one to it and two to Sentry.
  const redactsFirst = !fresh && name !== 'sentry' && rng.chance(0.15)
  app.readsLate ||= redactsFirst
  feed.redactsFirst = redactsFirst
  const wrapped = redactsFirst
    ? withRedaction(
        made,
        {
          redaction: async text => {
            await sleep(rng.int(1, 4))
            if (rng.chance(0.02)) {
              throw new Error('model failed')
            }
            return { redactedText: text }
          }
        },
        { maxQueue: rng.pick([4, 1000]), onDropped, onError: ignore }
      )
    : made
  app.feeds.push(feed)
  own.tapped = tap(feed, wrapped, vendor)
  return own.tapped
}

const addSampling = (app: AppModel, rng: Rng): void => {
  if (rng.chance(0.4)) {
    app.config.sampling = {
      head: { DEBUG: 0, INFO: 0 },
      maxBufferedPerRequest: rng.pick([2, 100]),
      tail: {
        keep: () => {
          throw new Error('keep failed')
        },
        paths: ['/keep/**'],
        status: 400
      }
    }
  }
}

interface AppInput extends Parts {
  fresh?: SharedModule
  handler: (app: AppModel) => Handler
  logFile?: Pick<
    NonNullable<Options['config']>,
    'fileFormat' | 'logFilePath' | 'logRotation'
  >
  shape: Shape
}

const buildConfig = (input: AppInput): void => {
  const { app, fresh, logFile, rng } = input
  const { config } = app
  const redacts = rng.chance(0.6)
  Object.assign(config, {
    autoRedact: redacts,
    consoleFormat: rng.pick(['json', 'text']),
    customLogFormat: FORMAT,
    disableInternalLogger: rng.chance(0.2),
    // Off the adapters' own 200 and 5000 ms timeouts: work that ends in the very
    // millisecond of a deadline is in time, and nothing tells it from late.
    flushTimeoutMs: rng.pick([307, 5003]),
    logErrorPayload: rng.chance(0.3),
    logQueryParams: rng.chance(0.3),
    onError: ({ error, sink }: { error: unknown; sink: string }) => {
      app.errors.push({ error, sink })
      if (rng.chance(0.3)) {
        throw new Error('onError failed')
      }
    },
    redactKeys: redacts ? ['badge'] : undefined,
    redactPatterns: redacts ? [/cust_\w+/u] : undefined,
    service: app.name,
    showStartupMessage: false,
    timestamp: { translateTime: 'UTC:yyyy-mm-dd HH:MM:ss.SSS' },
    useAsyncLocalStorage: rng.chance(0.5),
    useColors: false,
    ...logFile
  })
  if (rng.chance(0.5)) {
    config.requestId = {
      generator: () => {
        const id = token('c')
        app.minting?.context.add(id)
        if (app.minting) {
          app.minting.rid = id
        }
        return id
      },
      header: rng.pick(['X-Request-Id', 'x-trace'])
    }
  }
  if (rng.chance(0.4)) {
    config.logFilter = {
      accessLine: { exclude: ['/quiet/**'] },
      exclude: ['/skip/**'],
      level: rng.chance(0.2) ? ['INFO', 'ERROR'] : undefined
    }
  }
  if (rng.chance(0.4)) {
    config.enrichers = [
      () => {
        throw new Error('enricher failed')
      },
      (() => Promise.reject(new Error('async enricher'))) as never,
      geoEnricher(),
      sizeEnricher(),
      userAgentEnricher(),
      traceparentEnricher(),
      request => {
        const scope = app.scopes.get(request)
        const id = token('c')
        scope?.context.add(id)
        return scope ? { enriched: id } : undefined
      },
      {
        response: ({ request }) => {
          const scope = app.scopes.get(request)
          const id = token('c')
          scope?.context.add(id)
          return { finished: scope ? id : '' }
        }
      }
    ]
  }
  if (rng.chance(0.4)) {
    config.waitUntil = async promise => {
      const at = now()
      const wait: AppModel['waits'][0] = {}
      app.waits.push(wait)
      try {
        await promise
      } catch {
        wait.rejected = true
      }
      wait.ms = now() - at
    }
  }
  addSampling(app, rng)
  const probe: Sink = { got: [], name: 'probe' }
  const memory = createMemoryTransport()
  const transports = [
    tap(probe, memory),
    addFeed(input, fresh),
    ...(rng.chance(0.5) ? [addFeed(input, undefined)] : []),
    ...(rng.chance(0.5) ? [faultyTransport(app, rng)] : [])
  ]
  // A transport must not see what another one did to the record before it.
  config.transports = rng.chance(0.5) ? transports.toReversed() : transports
  app.sinks.push(probe, ...app.feeds)
}

export const buildApp = (input: AppInput): void => {
  const { app, handler, shape } = input
  buildConfig(input)
  app.options.config = app.config
  app.plugin = logixlysia(app.options)
  app.root = mountRoutes(
    new Elysia({ aot: shape.aot }) as never,
    handler(app),
    shape,
    app.plugin
  )
}

export const newApp = (name: string): AppModel => {
  const config = {}
  return {
    config,
    deadlines: 0,
    errors: [],
    feeds: [],
    hasStuckTransport: false,
    late: [],
    lines: [],
    name,
    options: { config },
    readsLate: false,
    sinks: [],
    scopes: new Map(),
    waits: []
  } as unknown as AppModel
}

/** A request sits outside `include`, or its access line is hidden. */
export const hides = (app: AppModel, area: string): boolean =>
  app.config.logFilter?.exclude !== undefined && area === 'skip'
export const hidesAccessLine = (app: AppModel, area: string): boolean =>
  app.config.logFilter?.accessLine !== undefined && area === 'quiet'

let nextSeq = 0

interface LineKind {
  about?: boolean
  final?: boolean
  status?: number
  /** No request will rescue it. */
  unsampled?: boolean
}

/** Writes down a line the app has just logged. */
export const expectLine = (
  app: AppModel,
  scope: Scope,
  level: LogLevel,
  tokens: string[],
  { about, final, status, unsampled }: LineKind = {}
): void => {
  const { logFilter, sampling } = app.config
  if (scope.hidden || (logFilter?.level && !logFilter.level.includes(level))) {
    return
  }
  const held = sampling !== undefined && (level === 'INFO' || level === 'DEBUG')
  if (held && !scope.rescued) {
    // Past the cap, or with no request to rescue it, the line is gone.
    if (
      final ||
      unsampled ||
      scope.buffered >= (sampling?.maxBufferedPerRequest ?? 100)
    ) {
      return
    }
    scope.buffered += 1
  }
  nextSeq += 1
  app.lines.push({
    about,
    held: held && !scope.rescued,
    level,
    scope,
    seq: final || sampling ? undefined : nextSeq,
    status,
    time: now(),
    tokens: tokensOf([...scope.context, ...tokens].join(' '))
  })
}

export const LEVELS = ['DEBUG', 'INFO', 'WARNING', 'ERROR'] as const

const TEXT_LINE =
  /^\[?(?<service>app\d)?\]?\s*(?<time>\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d\.\d{3})Z? +(?<level>[A-Z]+) /u

/** Reads a console or a file line, in either format; `undefined` if it is none. */
export const parseLine = (
  text: string
): (Got & { service?: string }) | undefined => {
  if (text.startsWith('{')) {
    try {
      const item = JSON.parse(text) as Record<string, unknown>
      return {
        arrivedAt: now(),
        durationMs: item.durationMs as number,
        level: String(item.level),
        service: item.service as string,
        status: item.status as number,
        text,
        time: Date.parse(String(item.timestamp))
      }
    } catch {
      return undefined
    }
  }
  const groups = TEXT_LINE.exec(text)?.groups
  if (!groups) {
    return undefined
  }
  const status =
    /[=](?<status>\d{3}|-)= /u.exec(text)?.groups?.status ??
    / (?<status>\d{3}|-) [\d.]+ms/u.exec(text)?.groups?.status
  return {
    arrivedAt: now(),
    level: groups.level ?? '',
    service: groups.service,
    status: status === '-' ? undefined : Number(status),
    text,
    time: Date.parse(`${groups.time?.replace(' ', 'T')}Z`)
  }
}

export const times = (
  count: number,
  step: (index: number) => unknown
): Promise<void> =>
  inOrder(
    Array.from({ length: count }, (_, index) => index),
    step
  )
