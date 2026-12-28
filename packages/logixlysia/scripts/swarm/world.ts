import {
  promises as fs,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import nodePath from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gunzipSync } from 'bun'
import { Elysia } from 'elysia'
import type { AnyElysia } from 'elysia'
import { withRedaction } from '../../src/desertant'
import { flushLogixlysia, logixlysia } from '../../src/index'
import type { Options, Transport } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import { mount, twins, visit } from './app'
import { predict, rank, STREAM_MS } from './model'
import type { Line, Plan, Req } from './model'
import {
  ADAPTERS,
  bare,
  canon,
  isVendorLate,
  keyOf,
  reqOf,
  roundTrip,
  runs,
  SECRET,
  timeoutOf
} from './sinks'
import type { Adapter, Run } from './sinks'

const HOME = mkdtempSync(nodePath.join(tmpdir(), 'logixlysia-swarm-'))
process.on('exit', () => rmSync(HOME, { force: true, recursive: true }))
const MAX_SIZE = 2048
/** How long a flush handed to `waitUntil` may take. */
const HANDED_MS = 5000
const TURN_MS = 10
/** More turns than a flush needs, and far fewer than fit into `HANDED_MS`. */
const MOST_TURNS = 100
/** What the access line of a handler that threw has to say. */
const THROWN: Partial<Record<Req['out'], string[]>> = {
  genthrow: ['mid-stream'],
  throw: ['boom', 'inner']
}

export interface Failure {
  detail: string
  invariant: string
}

const minus = (all: string[], less: string[]): string[] => {
  const left = Map.groupBy(less, key => key)
  return all.filter(key => !left.get(key)?.pop())
}
/**
 * Counts turns, not time: a process the machine paused for long saw one. What
 * also needs the network is given turns that go through it, and one in which
 * the vendor keeps a request waiting is not counted.
 */
const eventually = async (
  done: () => boolean,
  trip?: () => Promise<void>,
  turns = 1000
): Promise<boolean> => {
  if (done() || turns === 0) {
    return done()
  }
  await Promise.all([Bun.sleep(2), trip?.()])
  return eventually(done, trip, trip && isVendorLate() ? turns : turns - 1)
}

const waiting = new Set<() => void>()
process.on('beforeExit', () => {
  if (waiting.size > 0) {
    for (const giveUp of waiting) {
      giveUp()
    }
    // Bun ends the process here unless something is open.
    setTimeout(() => 0, 1)
  }
})
/**
 * Whether `work` ends. A flush without a deadline has no bound, so no clock can
 * tell a hung one from one on a machine that stalls. But only a hung one leaves
 * this process with nothing to wait for, or sends one request without end.
 */
const ends = async (run: Run, work: Promise<unknown>): Promise<boolean> => {
  const { promise: idle, resolve } = Promise.withResolvers<boolean>()
  const giveUp = (): void => resolve(false)
  waiting.add(giveUp)
  try {
    return await Promise.race([
      work.then(() => true),
      run.endless.promise.then(() => false),
      idle
    ])
  } finally {
    waiting.delete(giveUp)
  }
}
const openFile = async (): Promise<void> => {
  const file = await fs.open(`${HOME}/turn`, 'a')
  await file.close()
}
let turning: Promise<void> | undefined
const takeTurn = async (): Promise<void> => {
  await Promise.all([Bun.sleep(TURN_MS), roundTrip(), openFile()])
  turning = undefined
}
/**
 * Whether `work` ends before so many turns have, less those it is excused. A
 * turn goes through all a flush can wait for, a timer, the vendor and the disk,
 * so a stall of any of them holds it up. All that wait at once share it.
 */
const endsWithin = (
  work: Promise<unknown>,
  turns: number,
  isExcused = () => false
): Promise<boolean> => {
  const ending = work.then(() => true)
  const wait = async (left: number): Promise<boolean> => {
    const ended = await Promise.race([ending, (turning ??= takeTurn())])
    return ended || (left > 0 && wait(isExcused() ? left : left - 1))
  }
  return wait(turns)
}
/**
 * Judges a flush that `waitUntil` was given. `cut` tells that it may have run
 * until its deadline, which began before this clock, and left lines behind.
 * That is right only if the machine held it up, so one that has had its turns
 * is `hung`.
 */
const judgeHanded = async (
  work: Promise<void>
): Promise<{ cut: boolean; hung: boolean }> => {
  const began = performance.now()
  const ended = await endsWithin(work, MOST_TURNS, isVendorLate)
  return { cut: performance.now() - began > HANDED_MS / 2, hung: !ended }
}

// Another app in this process, whose transport never answers. No flush of the
// app under test may wait for it.
const stuck: Transport = { log: () => Promise.withResolvers<never>().promise }
await new Elysia()
  .use(
    logixlysia({
      config: { transports: [stuck], useTransportsOnly: true }
    })
  )
  .handle(new Request('http://localhost/'))

type World = ReturnType<typeof boot>
/** The app under test, its sinks, and what each of them was told. */
const boot = (plan: Plan, id: number) => {
  const { config } = plan
  const { aot, rotate } = config
  const run: Run = {
    after: new Map(),
    calls: 0,
    console: [],
    endless: Promise.withResolvers(),
    mostEntries: 0,
    plan,
    refused: 0,
    stored: [],
    tries: new Map(),
    unread: 0
  }
  runs.set(id, run)
  const dir = `${HOME}/${id}`
  mkdirSync(dir, { recursive: true })
  const old = rotate?.old ? `${'o'.repeat(rotate.old)}\n` : ''
  if (old) {
    writeFileSync(`${dir}/app.log`, old)
  }
  const drops: Record<string, number> = {}
  /** How many lines there were each time a full queue gave one up. */
  const fulls: number[] = []
  const reported: Record<string, unknown[]> = { vendor: [] }
  const waits: ReturnType<typeof judgeHanded>[] = []
  const slow: string[] = []
  const gate = { open: Promise.resolve() }
  const [create] = ADAPTERS[config.adapter] as Adapter
  const batching = create({
    flushIntervalMs: config.timer ? 4 : 60_000,
    maxBatchSize: config.batch,
    maxConcurrentRequests: config.concurrent,
    maxEntriesPerRequest: config.perRequest,
    maxPendingBatches: config.pending,
    minLevel: config.minLevel,
    onDropped: ({ count, reason }) => {
      drops[reason] = (drops[reason] ?? 0) + count
      if (reason === 'queue-full') {
        fulls.push(run.console.length)
      }
    },
    onError: error => reported.vendor?.push(error),
    retries: config.retries,
    timeout: timeoutOf(config)
  })
  // Fails, and spoils the time it was given. That hurts no other transport.
  const broken: Transport = {
    log: (_level, _message, _meta, details) => {
      details?.time.setTime(0)
      throw new Error('broken transport')
    }
  }
  // Buffers some time after `log()`, and flushes once the gate is open.
  const buffered: string[] = []
  const late: Transport = {
    flush: async () => {
      await gate.open
      slow.push(...buffered.splice(0))
    },
    log: async (level, message, meta, details) => {
      const timestamp = details?.time.toISOString()
      const entry = bare({ ...meta, level, message, timestamp })
      await Bun.sleep(1)
      buffered.push(entry)
    }
  }
  const options: Options = {
    config: {
      autoRedact: config.autoRedact,
      consoleFormat: 'json',
      fileFormat: 'json',
      flushTimeoutMs: HANDED_MS,
      logFilePath: config.diskFull ? '/dev/full' : `${dir}/app.log`,
      logFilter: {
        ...(config.skip && { exclude: ['/skip/**'] }),
        ...(config.quiet && { accessLine: { exclude: ['/quiet/*'] } }),
        ...(config.noDebug && { level: ['INFO', 'WARNING', 'ERROR'] })
      },
      logQueryParams: config.query,
      logRotation: rotate && {
        compress: rotate.compress,
        maxFiles: rotate.maxFiles,
        maxSize: MAX_SIZE
      },
      onError: ({ error, sink }) => {
        reported[sink] = [...(reported[sink] ?? []), error]
      },
      requestId: true,
      sampling: config.sample
        ? { head: { DEBUG: 0, INFO: 0 }, tail: { status: 500 } }
        : undefined,
      showStartupMessage: false,
      transports: [broken, batching, ...(config.late ? [late] : [])],
      useAsyncLocalStorage: true,
      waitUntil: config.waitUntil
        ? work => waits.push(judgeHanded(work))
        : undefined
    }
  }
  const plugged = (inner?: AnyElysia): AnyElysia => {
    const plugin = logixlysia(options)
    const app = new Elysia({ aot }).use(plugin)
    for (const op of plan.ops) {
      if (op.t === 'ws' && inner) {
        const route = `/ws/q${id}r${op.id}p`
        const message = (ws: object): void => {
          ;(ws as { send: (text: string) => void }).send('pong')
          if (op.throws) {
            throw new Error('broken socket hook')
          }
        }
        app.ws(
          route,
          plugin.wrapWs(route, { close: () => 0, message, open: () => 0 })
        )
      }
    }
    return mount(app, inner)
  }

  const failures: Failure[] = []
  const check = (ok: unknown, invariant: string, ...facts: unknown[]): void => {
    if (!ok) {
      const all = facts.map(fact =>
        typeof fact === 'string' ? fact : canon(fact)
      )
      // Run numbers differ between a range and a replay.
      const detail = all.join(' ').replaceAll(/q\d+r/gu, 'r').slice(0, 400)
      failures.push({ detail, invariant })
    }
  }
  const exact = config.adapter === 'http'
  /** The first `upTo` lines that the vendor should get. */
  const due = (upTo?: number): { key: string; level: number }[] =>
    run.console
      .slice(0, upTo)
      .map(({ json, key }) => ({
        key: exact ? bare(json) : key,
        level: rank(json.level)
      }))
      .filter(({ level }) => level >= rank(config.minLevel))
  return {
    app: plugged(plugged()),
    asked: (upTo?: number): string[] => due(upTo).map(({ key }) => key),
    check,
    config,
    dir,
    dropped: () => Object.values(drops).reduce((a, b) => a + b, 0),
    drops,
    due,
    failures,
    fulls,
    gate,
    id,
    old,
    options,
    reported,
    run,
    slow,
    vendorHas: (): string[] =>
      run.stored.map(text => (exact ? bare(JSON.parse(text)) : keyOf(text))),
    waits
  }
}

interface Visited {
  path: string
  start: number
  took: number
}
/** One predicted line against the console. */
const checkLine = (
  world: World,
  req: Req,
  want: Line,
  visited: Visited
): void => {
  const { check, config, run } = world
  const { path, start, took } = visited
  const { context, key, level, status } = want
  const lines = run.console.filter(other => other.key === key && !other.seen)
  // A request sent twice at once can end in either order. The id tells the
  // lines apart, and without a line that has it the first one fails below.
  const line =
    lines.find(({ json }) => json.context?.requestId === context.requestId) ??
    lines[0]
  check(line, 'lost', key, level)
  if (!line) {
    return
  }
  line.seen = true
  const { durationMs, request, timestamp } = line.json
  const { pad, x, ...real } = line.json.context ?? {}
  const outer = key.endsWith('f')
  if (outer) {
    delete real.requestId
  }
  const link = request.url.replace(/[=].*/u, '=')
  const asked = `http://localhost/${req.kind}/${path}${config.query ? '?token=' : ''}`
  const is = [real, line.json.level, line.json.status, link]
  const ideal = [context, level, status, asked]
  check(isDeepStrictEqual(is, ideal), 'line', key, is, 'want', ideal)
  const threw = key.endsWith('z') && status && req.kind !== 'nope'
  const reasons = threw ? (THROWN[req.out] ?? []) : []
  const why = canon(line.json.error ?? null)
  check(
    reasons.every(reason => why.includes(reason)),
    'error',
    key,
    why
  )
  const ms = Date.parse(timestamp) - start
  check(ms >= -1 && ms <= Date.now() - start + 1, 'time', key, ms)
  // A forwarding app is done when it has the other app's `Response`.
  const streamed = /gen$|sse/u.test(req.out) && !outer
  const waited = req.wait + (streamed ? STREAM_MS : 0)
  const least = req.kind === 'nope' ? 0 : waited
  const right = durationMs > least - 1 && durationMs < took + 1
  check(!status || right, 'duration', key, durationMs, { least, took })
}

/** Sends requests; one that repeats waits for the visit before it. */
const client = (world: World) => {
  const { app, check, config, id, run } = world
  const turns = new Map<number, { last: Promise<unknown>; nth: number }>()
  const handle = async (
    req: Req,
    nth: number,
    path: string,
    going: Promise<Awaited<ReturnType<typeof visit>> & Visited>
  ): Promise<void> => {
    const got = await going
    const { requestId, seen } = got
    const { status } = seen
    const token = `${path.slice(0, -1)}h${nth}z`
    const lines = predict(config, req, { path, requestId, status, token })
    const written = (some: Line[]): Promise<boolean> =>
      eventually(() =>
        some.every(({ key }) => {
          const { length } = run.console.filter(line => line.key === key)
          return length > (key === path ? nth : 0)
        })
      )
    await written(lines.filter(({ key }) => !key.startsWith('aft')))
    const took = performance.now() - got.took
    run.after.get(token)?.()
    await written(lines)
    for (const line of lines) {
      checkLine(world, req, line, { path, start: got.start, took })
    }
    const plain = await visit(
      config.aot ? twins.ahead : twins.dynamic,
      req,
      path
    )
    const same = isDeepStrictEqual(seen, plain.seen)
    check(same, 'response', seen, 'without the plugin', plain.seen)
  }
  return (req: Req): Promise<void> => {
    const path = `q${id}r${req.id}p`
    const turn = turns.get(req.id)
    const nth = turn ? turn.nth + 1 : 0
    const go = async () => {
      const before = (await turn?.last) as { request: Request } | undefined
      const start = Date.now()
      const took = performance.now()
      return {
        path,
        start,
        took,
        ...(await visit(app, req, path, before?.request))
      }
    }
    const going = go()
    turns.set(req.id, { last: going, nth })
    return handle(req, nth, path, going)
  }
}

const orderOf = (name: string): number =>
  Number(/\d+(?=(?:\.gz)?$)/u.exec(name)?.[0] ?? Number.POSITIVE_INFINITY)
/** The files hold the console's lines in order, less what `maxFiles` deleted. */
const checkFiles = (world: World, when: string): string => {
  const { check, config, dir, old, run } = world
  const { rotate } = config
  if (config.diskFull) {
    return ''
  }
  const names = readdirSync(dir).toSorted((a, b) => orderOf(a) - orderOf(b))
  const files = names.map(name => {
    const bytes = readFileSync(`${dir}/${name}`)
    return String(name.endsWith('.gz') ? Buffer.from(gunzipSync(bytes)) : bytes)
  })
  const archives = names.filter(name => name !== 'app.log').length
  const keeps = rotate?.maxFiles ?? 0
  // The line that carries a file past `maxSize` is its last.
  const fits = files.every(
    file => !rotate || file.lastIndexOf('\n', file.length - 2) < MAX_SIZE
  )
  check(archives <= keeps && fits, 'rotation', when, names)
  const text = files.join('')
  const all = old + run.console.map(line => `${line.text}\n`).join('')
  const whole = archives < keeps || !rotate
  const lacks = minus(all.split('\n'), text.split('\n')).map(keyOf)
  const right = whole ? text === all : text && all.endsWith(text)
  check(right, 'file', when, archives, 'archives lack', lacks)
  return text
}

/** What was logged by then has arrived, or was reported as dropped. */
const checkDelivered = (world: World, when: string, upTo?: number): void => {
  const { asked, check, config, dropped, drops, run, slow, vendorHas } = world
  const lacks = minus(asked(upTo), vendorHas())
  check(
    lacks.length <= dropped(),
    'delivery',
    when,
    config.adapter,
    drops,
    lacks
  )
  const all = run.console.slice(0, upTo).map(({ json }) => bare(json))
  const slower = config.late ? minus(all, slow) : []
  check(slower.length === 0, 'delivery', when, 'slow transport', slower)
}

/** Whether the vendor's script lets a request fail for good. */
const mayFail = ({
  adapter,
  concurrent,
  replies,
  retries
}: World['config']): boolean => {
  const script = `${[...replies, ...replies, ...replies].join(',')},`
  const plain = script.replaceAll('err', adapter === 'otlp' ? 'bad' : 'retry')
  // With one request at a time the scripted answers come in their order.
  const row = concurrent > 1 ? 'retry' : 'retry,'.repeat(retries + 1)
  return /bad|hang|hold/u.test(plain) || plain.includes(row)
}

/**
 * Plays each drop of a full queue again: the oldest of the quietest goes, or
 * the new line when none is quieter. Lines leave a queue from its front, so a
 * full one holds the last lines that have not been given up.
 */
const checkEviction = ({
  check,
  config,
  drops,
  due,
  fulls,
  run,
  vendorHas
}: World): void => {
  // A closed queue takes no line, so its lines are not the last ones.
  if (drops.closed) {
    return
  }
  const all = due()
  const gone = new Set<(typeof all)[number]>()
  for (const lines of fulls) {
    // A transport gets a line just before the console does.
    const before = due(lines).length
    const added = all[before]
    const held = all
      .slice(0, before)
      .filter(line => !gone.has(line))
      .slice(-config.pending * config.batch)
    const quietest = Math.min(...held.map(({ level }) => level))
    const victim =
      added && added.level > quietest
        ? held.find(({ level }) => level === quietest)
        : added
    if (victim) {
      gone.add(victim)
    }
  }
  const kept = all.filter(line => !gone.has(line)).map(({ key }) => key)
  const given = new Set([...gone].map(({ key }) => key))
  // Stored twice after an unread request, a kept line passes for one given up
  // that has its key.
  const isKept = (key: string): boolean => run.unread > 0 && kept.includes(key)
  const wrong = minus(vendorHas(), kept).filter(
    key => given.has(key) && !isKept(key)
  )
  check(wrong.length === 0, 'eviction', config.adapter, 'was sent', wrong)
}

/** Whether the logger had to give up a request that may have been stored. */
const hasUnread = ({ config, run }: World): boolean =>
  config.replies.includes('hang') || run.unread > 0

const checkVendor = (world: World): void => {
  const { asked, check, config, dropped, drops, run, vendorHas } = world
  const { adapter, batch, pending, perRequest, replies, retries } = config
  const {
    closed = 0,
    'queue-full': full = 0,
    rejected = 0,
    'send-failed': failed = 0
  } = drops
  const unread = hasUnread(world)
  const wanted = asked()
  const lacks = minus(wanted, vendorHas()).length
  // A given-up or unread request may have been stored, so its count may be
  // both. A batch split by a 413 counts whole when one half fails. An entry
  // stored twice after an unread request passes for one that has its key.
  const repeated = wanted.length - new Set(wanted).size
  const unsure =
    closed +
    (unread ? repeated : 0) +
    (unread || replies.includes('big') ? failed : 0) +
    (unread ? rejected : 0)
  // Sent again after an unread refusal, an entry is refused twice.
  const twice = run.unread > 0 && retries > 0
  const honest =
    lacks >= dropped() - unsure &&
    (twice || run.refused <= failed + closed) &&
    (mayFail(config) || run.unread > 0 || failed === 0) &&
    (full === 0 || wanted.length > pending * batch)
  check(honest, 'dropped', adapter, drops, { lacks, refused: run.refused })
  const again = minus(vendorHas(), wanted)
  const strange = unread ? again.filter(key => !wanted.includes(key)) : again
  check(strange.length === 0, 'duplicate', adapter, strange)
  check(run.mostEntries <= perRequest, 'batch', run.mostEntries)
}

/** The stored entries against the console: their order, and their times. */
const checkStored = (world: World): void => {
  const { check, config, run } = world
  const { adapter, concurrent } = config
  // Only a 404 repeats its key, and then which line it is cannot be told.
  const known = run.stored.filter(entry => !keyOf(entry).endsWith('p'))
  const keys = run.console.map(line => line.key)
  const places = known.map(entry => keys.indexOf(keyOf(entry)))
  const ordered = places.every((place, i) => place >= (places[i - 1] ?? 0))
  const loose = concurrent > 1 || hasUnread(world) || adapter === 'loki'
  check(loose || ordered, 'order', adapter, places)
  for (const [i, entry] of known.entries()) {
    const time = run.console[places[i] as number]?.json.timestamp
    const ms = Date.parse(time)
    const right = [time, `${ms}`, `${ms / 1000}`].some(at => entry.includes(at))
    check(right, 'time', adapter, time, entry)
  }
}

const isBroken = (error: unknown): boolean => String(error).includes('broken')
/** What `onError` was told. */
const checkReports = (world: World, deadlines: number): void => {
  const { check, config, dropped, reported, run } = world
  const {
    file = [],
    shutdown = [],
    transport = [],
    vendor = [],
    ...others
  } = reported
  const disk = config.diskFull && run.console.length > 0
  check(file.length > 0 === disk, 'onError', 'file', file.map(String))
  const broken = transport.filter(isBroken).length
  const well = config.replies.every(reply => reply === 'ok') && dropped() === 0
  const theirs = [...vendor, ...transport.filter(error => !isBroken(error))]
  const odd = [...Object.values(others).flat(), ...(well ? theirs : [])]
  check(odd.length === 0, 'onError', odd.map(String))
  check(broken === run.console.length, 'onError', broken, 'failures')
  const { length } = shutdown
  const told = config.late ? length === deadlines : length <= deadlines
  check(told, 'onError', length, 'reports of', deadlines, 'deadlines')
}

/** A real socket: the upgrade, its open, one message and its close. */
const checkSocket = async (
  world: World,
  op: { id: number; throws: boolean }
): Promise<void> => {
  const { app, check, config, id, run } = world
  const key = `q${id}r${op.id}p`
  const before = process.listeners('beforeExit')
  app.listen({ hostname: '127.0.0.1', port: 0 })
  // Elysia stops a server from here when the process ends, and never takes the
  // listener back, so it would keep this app for the rest of the run.
  for (const listener of process.listeners('beforeExit')) {
    if (!before.includes(listener)) {
      process.off('beforeExit', listener)
    }
  }
  const socket = new WebSocket(`ws://127.0.0.1:${app.server?.port}/ws/${key}`)
  socket.addEventListener('open', () => socket.send('ping'))
  socket.addEventListener('message', () => socket.close(1000), { once: true })
  const want = [
    'INFO 101',
    'INFO 200',
    op.throws ? 'ERROR undefined' : 'INFO 200',
    'INFO 200'
  ].filter(line => !(config.sample && line.startsWith('INFO')))
  const lines = () => run.console.filter(line => line.key === key)
  await eventually(
    () =>
      socket.readyState === WebSocket.CLOSED && lines().length >= want.length
  )
  for (const line of lines()) {
    line.seen = true
  }
  const got = lines().map(({ json }) => `${json.level} ${json.status}`)
  check(isDeepStrictEqual(got.toSorted(), want.toSorted()), 'ws', got, want)
  if (config.waitUntil) {
    // A socket's lines belong to no request, so nothing hands them over.
    world.waits.push(judgeHanded(flushLogixlysia(world.options)))
  }
  // Bun 1.3 never settles this stop when a socket has just closed.
  await Promise.race([app.server?.stop(true), Bun.sleep(5)])
}

const BAD_TIMES = {
  invalid: new Date(Number.NaN),
  none: undefined,
  ok: new Date(),
  text: 'yesterday'
}
/** A hand-written transport behind the redaction wrapper, with any `time`. */
const checkMasked = async (
  { check }: World,
  time: keyof typeof BAD_TIMES
): Promise<void> => {
  const memory = createMemoryTransport()
  const masked = withRedaction(memory, {
    redaction: text =>
      Promise.resolve({ redactedText: text.replaceAll(SECRET, '') })
  })
  const details = { time: BAD_TIMES[time] as Date }
  const start = Date.now()
  await masked.log('INFO', `password=${SECRET}`, { token: SECRET }, details)
  await masked.flush?.()
  const [record] = memory.records
  const at = record?.timestamp.getTime() ?? Number.NaN
  const right = time === 'ok' ? at === details.time.getTime() : at >= start
  check(memory.records.length === 1 && right, 'masked', time, at)
  check(!canon(memory.records).includes(SECRET), 'redact', 'masked')
}

let runCount = 0

export const execute = async (
  plan: Plan,
  notes: string[]
): Promise<Failure[]> => {
  runCount += 1
  const world = boot(plan, runCount)
  const { asked, check, config, dropped, drops, gate, options, run } = world
  const send = client(world)
  const work = new Set<Promise<void>>()
  const settle = async (): Promise<void> => {
    await Promise.all(work)
    work.clear()
  }
  /** What one of these left at its deadline, a flush without one still sends. */
  const handedOver = async (when: string): Promise<void> => {
    const flushes = await Promise.all(world.waits.splice(0))
    check(!flushes.some(({ hung }) => hung), 'hang', when, 'waitUntil')
    await (flushes.some(({ cut }) => cut) && flushLogixlysia(options))
  }
  let deadlines = 0
  const flush = async (close: boolean, timeoutMs?: number): Promise<void> => {
    const when = `${close ? 'close' : 'flush'} ${timeoutMs ?? ''}`
    const upTo = run.console.length
    if (timeoutMs !== undefined) {
      // The slow transport is stuck, so only the deadline can end this.
      const { promise, resolve }: PromiseWithResolvers<void> =
        Promise.withResolvers()
      gate.open = promise
      deadlines += timeoutMs > 0 ? 1 : 0
      const flushed = flushLogixlysia(options, { close, timeoutMs })
      const turns = MOST_TURNS + timeoutMs / TURN_MS
      check(await endsWithin(flushed, turns), 'hang', when)
      resolve()
      return
    }
    const flushed =
      config.waitUntil && !close
        ? handedOver(when)
        : flushLogixlysia(options, { close })
    check(await ends(run, flushed), 'hang', when)
    checkDelivered(world, when, upTo)
    if (work.size === 0) {
      checkFiles(world, when)
    }
  }
  for await (const op of plan.ops) {
    if (op.t === 'req' || op.t === 'reuse') {
      const req = op.t === 'req' ? op : reqOf(run, op.of)
      if (req) {
        work.add(send(req))
      }
    } else if (op.t === 'masked') {
      await checkMasked(world, op.time)
    } else if (op.t === 'ws') {
      await settle()
      await checkSocket(world, op)
    } else if (op.t === 'close' || op.t === 'flush') {
      // A request in flight has handed `waitUntil` nothing yet.
      await (config.waitUntil && settle())
      await flush(op.t === 'close', op.deadline)
    } else {
      await settle()
      if (op.t === 'idle' && config.timer) {
        // Nobody flushes: the interval timer alone must send what is waiting.
        const sent = (): boolean =>
          minus(asked(), world.vendorHas()).length <= dropped()
        check(await eventually(sent, roundTrip), 'timer', config.adapter, drops)
      }
    }
  }
  // A deadline may leave writes running; what is judged is where they end.
  check(
    await ends(run, flushLogixlysia(options, { close: true })),
    'hang',
    'last close'
  )

  const extra = run.console.filter(line => !line.seen).map(line => line.text)
  check(extra.length === 0, 'extra', extra)
  const text = checkFiles(world, 'end')
  checkDelivered(world, 'end')
  checkVendor(world)
  checkEviction(world)
  checkStored(world)
  checkReports(world, deadlines)
  check(world.slow.length <= run.console.length, 'duplicate', 'slow transport')
  const console = run.console.map(line => line.text)
  const sinks = [...console, ...world.slow, ...run.stored, text]
  const leak = sinks.find(sink => config.autoRedact && sink.includes(SECRET))
  check(!leak, 'redact', leak?.slice(Math.max(0, leak.indexOf(SECRET) - 200)))

  notes.push(`config ${canon(config)}`, `drops ${canon(drops)}`)
  runs.delete(world.id)
  return world.failures
}
