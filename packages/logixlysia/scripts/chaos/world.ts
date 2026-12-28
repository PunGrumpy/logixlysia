import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Elysia } from 'elysia'
import * as shared from '../../src/adapters/shared'
import { flushLogixlysia, logixlysia } from '../../src/index'
import type { LogRotationConfig } from '../../src/interfaces'
import { buildApp, mountRoutes, newApp, parseLine, times } from './app'
import type { AppModel, Fail, Feed, Got, Shape } from './app'
import {
  checkArchives,
  checkDelivery,
  checkFile,
  checkSinks,
  checkText,
  lostEchoes
} from './check'
import type { LogFile } from './check'
import { describe, resetTokens, revoked, throwing } from './payload'
import {
  disk,
  drive,
  ignore,
  inOrder,
  nearNextDigit,
  now,
  reset,
  sleep,
  isStuck
} from './sim'
import type { Rng } from './sim'
import {
  controlHandler,
  handlerFor,
  openSocket,
  runJob,
  visitApp
} from './traffic'
import type { World } from './traffic'
import { openVendors } from './vendor'

type ExitListener = () => unknown
const EXIT_EVENTS = ['beforeExit', 'exit'] as const

const listenersOf = (event: (typeof EXIT_EVENTS)[number]): ExitListener[] =>
  process.listeners(event as 'exit') as ExitListener[]

let ownListeners: ExitListener[] = []

/** Lets src add its exit listeners, so those of a fresh copy can be told apart. */
export const warmUp = async (): Promise<void> => {
  openVendors(ignore)
  const transport = shared.createHttpTransport({
    body: () => '',
    headers: {},
    name: 'warm-up',
    options: { onError: ignore, retries: 0 },
    url: 'http://vendor.localhost'
  })
  transport.log('INFO', '')
  await Promise.allSettled([transport.close()])
  ownListeners = EXIT_EVENTS.flatMap(listenersOf)
}

let current: World
const controls = new Map<string, Elysia>()
const controlFor = (shape: Shape): Elysia => {
  const key = JSON.stringify(shape)
  const known = controls.get(key)
  if (known) {
    return known
  }
  const made = mountRoutes(
    new Elysia({ aot: shape.aot }) as never,
    controlHandler(() => current),
    shape
  )
  controls.set(key, made)
  return made
}

const reportsOf = ({ errors }: AppModel): number =>
  errors.filter(({ sink }) => sink === 'shutdown').length

interface StopHook {
  fn: (app: Elysia) => unknown
}

const owed = (feed: Feed): number => {
  const { dropped, got, refusedEchoes, vendor } = feed
  const missing = got.length - vendor.stored.length - dropped - refusedEchoes
  return missing > 0 ? Math.max(0, missing - lostEchoes(feed)) : missing
}

type FlushKind = 'close' | 'flush' | 'stop'

const endApp = async (
  app: AppModel,
  how: FlushKind,
  timeoutMs: number
): Promise<void> => {
  // Elysia keeps no stop hook of a plugin inside `group()`.
  const { stop } = (app.root as unknown as { event: { stop?: StopHook[] } })
    .event
  if (how === 'stop' && stop) {
    await Promise.all(stop.map(hook => hook.fn(app.root)))
  } else {
    const close = how === 'close'
    await flushLogixlysia(app.options, { close, timeoutMs })
  }
}

/**
 * One flush or shutdown: inside its deadline, with a report exactly when the
 * deadline passed, and with nothing of its own left behind when it did not.
 */
const flushApp = async (
  fail: Fail,
  app: AppModel,
  how: FlushKind,
  timeoutMs: number
): Promise<void> => {
  const limit = how === 'stop' ? (app.config.flushTimeoutMs ?? 0) : timeoutMs
  const startedAt = now()
  const before = reportsOf(app)
  const handed = app.feeds.map(feed => feed.got.length)
  const late = app.late.map(transport => transport.before())
  const calm =
    !app.hasStuckTransport &&
    disk().slowMs === 0 &&
    app.feeds.every(({ vendor }) => vendor.mode === 'healthy')
  await endApp(app, how, limit)
  const took = now() - startedAt
  if (took > limit) {
    fail('flush', `${how} took ${took}ms of ${limit}ms`)
  }
  // Work can also end in the very millisecond of the deadline, ahead of it.
  const ended =
    reportsOf(app) === before &&
    !app.hasStuckTransport &&
    app.feeds.every(feed => owed(feed) === 0)
  if (took >= limit && !ended) {
    app.deadlines += 1
    if (calm && limit >= 60_000) {
      fail('flush', `${how} waited ${took}ms for something that is not its own`)
    }
    return
  }
  for (const [index, feed] of app.feeds.entries()) {
    const since = feed.got.length - (handed[index] ?? 0)
    if (
      feed.vendor.ambiguous === 0 &&
      !feed.vendor.sawSplit &&
      owed(feed) > since
    ) {
      fail(
        'flush',
        `${how} ended and ${feed.name} still held ${owed(feed) - since} entries`
      )
    }
  }
  for (const [index, transport] of app.late.entries()) {
    if (transport.delivered() < (late[index] ?? 0)) {
      fail('flush', `${how} ended before a slow log() had been delivered`)
    }
  }
}

/** The process runs out of work, as Bun and Node tell it, and then exits. */
const exitProcess = async (fail: Fail, feeds: Feed[]): Promise<void> => {
  const startedAt = now()
  const [beforeExit = [], exit = []] = EXIT_EVENTS.map(event =>
    listenersOf(event).filter(listener => !ownListeners.includes(listener))
  )
  for (const { vendor } of feeds) {
    // Exit sends through a hold, as a flush does.
    vendor.flushing(1)
  }
  await times(5, async () => {
    if (feeds.some(feed => owed(feed) > 0)) {
      await Promise.all(beforeExit.map(listener => listener()))
    }
  })
  // A hook that logs while it is told of the losses loses that line too.
  for (const feed of feeds) {
    feed.echoes = true
  }
  for (const listener of exit) {
    listener()
  }
  if (now() - startedAt > 10_100) {
    fail(
      'flush',
      `adapters held the process ${now() - startedAt}ms before exit`
    )
  }
  for (const feed of feeds) {
    checkDelivery(fail, feed)
  }
}

const dropFreshListeners = (): void => {
  for (const event of EXIT_EVENTS) {
    for (const listener of listenersOf(event)) {
      if (!ownListeners.includes(listener)) {
        process.off(event, listener)
      }
    }
  }
}

const planFile = (rng: Rng, directory: string): LogFile => {
  const kind = rng.pick([
    'none',
    'size',
    'size',
    'size',
    'interval',
    'interval'
  ])
  const rotation: LogRotationConfig | undefined =
    kind === 'none'
      ? undefined
      : {
          compress: rng.chance(0.5),
          interval: kind === 'interval' ? '1h' : undefined,
          maxFiles: rng.pick([undefined, undefined, 1, 3, '1h']),
          maxSize: kind === 'size' ? rng.pick([300, 2000, 20_000]) : undefined
        }
  return {
    apps: [],
    faults: false,
    path: path.join(directory, 'logs', 'app.log'),
    rotation
  }
}

const breakDisk = (rng: Rng, file: LogFile): void => {
  const faults = disk()
  faults.slowMs = rng.pick([0, 0, 5, 100])
  if (file.rotation?.maxFiles !== undefined || rng.chance(0.2)) {
    return
  }
  const fault = rng.pick(['gzip', 'mkdir', 'rename', 'short', 'write'] as const)
  faults[fault] = rng.int(1, 4)
  file.faults = fault !== 'short'
}

const allowed = (app: AppModel, file: LogFile): Set<string> =>
  new Set([
    'adapter',
    'shutdown',
    'transport',
    ...(app.config.enrichers ? ['enricher'] : []),
    ...(app.config.sampling ? ['sampling'] : []),
    ...(file.faults ? ['file', 'rotation'] : [])
  ])

/** Forks hand over their own lifetime and a flush, so theirs may run longer. */
const FORK_MS = 200

const checkWaits = (fail: Fail, { config, waits }: AppModel): void => {
  const limit = (config.flushTimeoutMs ?? 0) + FORK_MS
  const wrong = waits.find(
    ({ ms, rejected }) => rejected || ms === undefined || ms > limit
  )
  if (wrong) {
    fail(
      'flush',
      `a promise given to waitUntil ${wrong.rejected ? 'rejected' : `took ${wrong.ms}ms of ${limit}ms`}`
    )
  }
}

const live = async (
  world: World,
  file: LogFile,
  fresh: boolean
): Promise<void> => {
  const { apps, fail, rng } = world
  await times(rng.int(3, 14), async index => {
    const app = rng.pick(apps)
    const start = async (): Promise<void> => {
      await sleep(rng.int(1, 300))
      switch (rng.int(0, 9)) {
        case 0: {
          await runJob(world, app)
          return
        }
        case 1: {
          await openSocket(world, app)
          return
        }
        case 2: {
          const how = rng.pick(['flush', 'stop'] as const)
          await flushApp(fail, app, how, rng.pick([101, 1003, 60_007]))
          return
        }
        case 3: {
          // Closes the files of every app, which open again at their next line.
          await flushLogixlysia({}, { close: true })
          return
        }
        default: {
          await visitApp(world, app)
        }
      }
    }
    running.push(start())
    if (index % 4 === 3) {
      await sleep(rng.pick([1, 50, 400]))
    }
  })
  await Promise.all(running.splice(0))
  // Work a handler left behind, and what it logs.
  await sleep(2000)
  await inOrder(HOSTILE_CALLS, call => checkHostileCall(fail, call))
  if (fresh) {
    const feeds = apps
      .flatMap(app => app.feeds)
      .filter(({ name }) => name === 'fresh')
    await exitProcess(fail, feeds)
  }
  // With its vendor back, a queue gets rid of all it holds without a flush.
  const modes = apps
    .flatMap(app => app.feeds)
    .map(feed => [feed, feed.vendor.mode] as const)
  for (const [{ vendor }] of modes) {
    vendor.mode = 'healthy'
  }
  await sleep(3 * 3_600_000)
  for (const [feed, mode] of modes) {
    if (
      feed.vendor.ambiguous === 0 &&
      !feed.vendor.sawSplit &&
      owed(feed) > 0
    ) {
      fail(
        'delivery',
        `${feed.name} still holds ${owed(feed)} entries after 3 idle hours`
      )
    }
    feed.vendor.mode = rng.chance(0.5) ? mode : 'healthy'
  }
  if (!fresh) {
    await Promise.all(
      apps.map(app => times(rng.int(0, 3), () => runJob(world, app)))
    )
    // Files rotated within one millisecond, with nothing after to hide a mistake.
    disk().slowMs = 0
    nearNextDigit(rng.int(20, 36))
    await runJob(world, file.apps.at(-1) ?? rng.pick(apps), 20)
    await flushLogixlysia({})
    checkArchives(fail, file)
  }
  file.faults ||= disk().write + disk().mkdir > 0
  await Promise.all(
    apps.map(app =>
      flushApp(fail, app, rng.pick(['stop', 'close']), rng.pick([1003, 60_007]))
    )
  )
  Object.assign(disk(), { slowMs: 0 })
  await Promise.all(apps.map(app => flushApp(fail, app, 'close', 60_007)))
  await sleep(600_000)
}
const running: Promise<void>[] = []

/** Values that cannot be read, made fresh for each call. */
const HOSTILE_CALLS = [
  ['error', revoked],
  ['error', () => [Object.create(null)]],
  [
    'error',
    () => Object.defineProperty(new Error('x'), 'message', { get: throwing })
  ],
  ['info', revoked],
  ['mergeContext', revoked],
  [
    'mergeContext',
    () => Object.defineProperty({}, 'bad', { enumerable: true, get: throwing })
  ]
] as const

/**
 * One of them handed straight to a logging call. Kept apart from the traffic,
 * where one such call would hide whatever else fails.
 */
const checkHostileCall = async (
  fail: Fail,
  [call, make]: (typeof HOSTILE_CALLS)[number]
): Promise<void> => {
  const value = make()
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          disableInternalLogger: true,
          showStartupMessage: false,
          transports: [{ log: ignore }]
        }
      })
    )
    .get('/', ({ log }) => {
      if (call === 'info') {
        log.info('x', value as never)
      } else {
        log[call](value as never)
      }
      return 'ok'
    })
  const { status } = await app.handle(new Request('http://localhost/'))
  if (status !== 200) {
    fail(
      'response',
      `log.${call}() of an unreadable value made the response ${status}`
    )
  }
}

/** `stuck` when work of this seed still runs, so no other seed may follow. */
interface Outcome {
  failures: { detail: string; invariant: string }[]
  notes: string[]
  stuck: boolean
}

interface Printed {
  line: string
  method: string
}

const CONSOLE_METHODS: Record<string, string> = {
  DEBUG: 'debug',
  ERROR: 'error',
  INFO: 'info',
  WARNING: 'warn'
}

const readConsole = (fail: Fail, printed: Printed[]): Got[] => {
  const onConsole: Got[] = []
  for (const { line, method } of printed) {
    const item = parseLine(line)
    if (item) {
      onConsole.push(item)
      const { level } = item
      if (method !== CONSOLE_METHODS[level]) {
        fail('truth', `a ${level} line went to console.${method}`)
      }
      // Elysia prints what a stream throws.
    } else if (!/^\[logixlysia\]|^(?:Error: |text c|\[object)/u.test(line)) {
      fail(
        'access-line',
        `console got a line that is no record: ${line.slice(0, 200)}`
      )
    }
  }
  return onConsole
}

const checkApp = (
  { fail, never }: World,
  app: AppModel,
  onConsole: Got[],
  file: LogFile,
  fresh: boolean
): void => {
  const own = onConsole.filter(
    item => (item as { service?: string }).service === app.name
  )
  checkSinks(fail, app, own, never)
  checkWaits(fail, app)
  const reports = reportsOf(app)
  if (reports !== app.deadlines) {
    fail(
      'flush',
      `${app.name}: ${app.deadlines} deadlines passed and ${reports} timeouts were reported`
    )
  }
  for (const feed of app.feeds) {
    if (!(fresh && feed.name === 'fresh')) {
      checkDelivery(fail, feed)
    }
  }
  for (const { error, sink } of app.errors) {
    const text =
      error instanceof Error
        ? `${error.message} ${describe(error.cause)}`
        : describe(error)
    checkText(
      fail,
      `${app.name} onError`,
      text,
      never,
      app.config.autoRedact === true
    )
    if (!allowed(app, file).has(sink)) {
      fail('truth', `${app.name} reported a ${sink} failure: ${text}`)
    }
  }
}

/** Plays one seed and returns every invariant that did not hold. */
export const play = async (seed: number): Promise<Outcome> => {
  const failures: Outcome['failures'] = []
  const fail: Fail = (invariant, detail) => {
    failures.push({ detail, invariant })
  }
  const printed: Printed[] = []
  const rng = reset(seed, (method, line) => printed.push({ line, method }))
  resetTokens()
  running.length = 0
  const directory = mkdtempSync(path.join(tmpdir(), 'logixlysia-chaos-'))
  const grouped = rng.chance(0.15)
  const shape: Shape = {
    aot: rng.chance(0.85),
    grouped,
    // An earlier hook that answers keeps the error from a plugin with only hooks.
    mapsErrors: !grouped && rng.chance(0.25)
  }
  const world: World = {
    apps: [],
    compiled: shape.aot && !shape.grouped,
    control: controlFor(shape),
    fail,
    grouped,
    never: new Set(),
    rng
  }
  current = world
  const file = planFile(rng, directory)
  const vendors = openVendors(fail)
  // Its own copy of the module, since what a process does at exit is done once.
  const fresh = rng.chance(0.3)
    ? ((await import(
        `../../src/adapters/shared.ts?seed=${seed}`
      )) as typeof shared)
    : undefined
  for (let index = 0; index < rng.int(1, 3); index += 1) {
    const app = newApp(`app${index}`)
    const logs = rng.chance(0.6)
    buildApp({
      app,
      fail,
      fresh: index === 0 ? fresh : undefined,
      handler: handlerFor(world),
      logFile: logs
        ? {
            fileFormat: rng.pick(['json', 'text']),
            logFilePath: file.path,
            logRotation: file.rotation
          }
        : undefined,
      rng,
      shape,
      vendors
    })
    if (logs) {
      file.apps.push(app)
    }
    world.apps.push(app)
  }
  breakDisk(rng, file)

  const onRejection = (reason: unknown): void => {
    fail('response', `an unhandled rejection: ${describe(reason)}`)
  }
  process.on('unhandledRejection', onRejection)
  let stuck = false
  try {
    await drive(live(world, file, fresh !== undefined))
  } catch (error) {
    stuck = isStuck(error)
    fail(
      'flush',
      error instanceof Error ? (error.stack ?? error.message) : String(error)
    )
  } finally {
    process.off('unhandledRejection', onRejection)
    dropFreshListeners()
  }

  const onConsole = readConsole(fail, printed)
  for (const app of world.apps) {
    checkApp(world, app, onConsole, file, fresh !== undefined)
  }
  checkFile(fail, file, world.never)
  rmSync(directory, { force: true, recursive: true })
  return {
    failures,
    notes: world.apps.map(
      app =>
        `${app.name} ${describe(app.config)} lines=${app.lines.length} feeds=${app.feeds.map(feed => `${feed.name}:${feed.vendor.mode}:${feed.got.length}/${feed.vendor.stored.length}/${feed.dropped}`).join(',')}`
    ),
    stuck
  }
}
