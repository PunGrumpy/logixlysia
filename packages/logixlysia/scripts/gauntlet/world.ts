import { flushLogixlysia } from '../../src/index'
import type { LogLevel } from '../../src/interfaces'
import {
  LATE,
  liveFile,
  keyOf,
  logDirect,
  recordKey,
  makeApp,
  makeVisit,
  resetRuns,
  runJob,
  runSocket
} from './app'
import type { App, Line, Report } from './app'
import {
  OLD,
  checkFile,
  checkSink,
  checkText,
  checkVendor,
  ownOf
} from './check'
import type { Got } from './check'
import { disk, installDisk, plant, resetDisk } from './disk'
import type { Op, Plan } from './plan'
import {
  DAY,
  drive,
  happens,
  installClock,
  mono,
  nearNextDigit,
  quiet,
  resetClock,
  skewClock,
  sleep
} from './sim'
import { installFetch, makeVendor, resetVendors } from './vendor'
import type { Vendor } from './vendor'

export interface Failure {
  detail: string
  invariant: string
}

/** Longer than any wait a healthy vendor or a timeout can cause. */
const LONG = 600_000
const LEVELS: LogLevel[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR']

let failures: Failure[] = []
const report: Report = (invariant, detail) => {
  const isNew = failures.every(failure => failure.invariant !== invariant)
  if (isNew || failures.length < 5) {
    failures.push({ detail: detail.replaceAll(/\s+/gu, ' '), invariant })
  }
}

let printed: Got[] = []
let consoleThrows = false

const METHODS = {
  debug: 'DEBUG',
  error: 'ERROR',
  info: 'INFO',
  log: 'INFO',
  warn: 'WARNING'
} as const

const crash = (error: unknown): void => {
  report('crash', error instanceof Error ? String(error.stack) : `${error}`)
}

const print = (method: string, level: string, args: unknown[]): void => {
  if (consoleThrows && method === 'error') {
    throw new Error('hostile console')
  }
  const text = args.map(String).join(' ')
  printed.push({ key: keyOf(text), level, text })
}

/** Has to run once, before the first play. */
export const install = (): void => {
  installClock()
  installDisk()
  installFetch(report, keyOf)
  for (const [method, level] of Object.entries(METHODS)) {
    Reflect.set(console, method, (...args: unknown[]) =>
      print(method, level, args)
    )
  }
  process.on('unhandledRejection', crash)
  process.on('uncaughtException', crash)
}

const rank = (level: LogLevel): number => LEVELS.indexOf(level)

/** What the transports of an app were handed so far, by key. */
const handedTo = (vendor: Vendor, apps: App[]): string[] => {
  const least = rank(vendor.options.minLevel ?? 'DEBUG')
  return apps
    .filter(app => app.vendors.includes(vendor))
    .flatMap(({ memory }) =>
      memory.records
        .filter(({ level }) => rank(level) >= least)
        .map(({ message, meta }) => recordKey(message, meta))
    )
}

const droppedBy = ({ dropped }: Vendor): number =>
  Object.entries(dropped)
    .filter(([reason]) => reason !== 'rejected')
    .reduce((sum, [, count]) => sum + count, 0)

interface World {
  apps: App[]
  plan: Plan
  vendors: Vendor[]
}

/**
 * Remembers what was logged before a flush. The function it gives back checks,
 * once the flush ended in time, that none of it is still held.
 */
const beforeFlush = (world: World, app: App, how: string): (() => void) => {
  const held = app.vendors.map(vendor => ({
    keys: handedTo(vendor, world.apps),
    sent: vendor.sent,
    vendor
  }))
  const index = world.apps.indexOf(app)
  const live = liveFile(world.plan, index)
  const raw = disk.renamed.filter(name => name.startsWith(live))
  const records = app.memory.records.map(({ message, meta }) =>
    recordKey(message, meta)
  )
  return () => {
    for (const { keys, sent, vendor } of held) {
      const open = [...vendor.open].filter(id => id < sent)
      if (open.length > 0) {
        report('flush', `${how} ended while ${vendor.kind} had a request open`)
      }
      const waiting = keys.filter(
        key => !(vendor.acked.has(key) || vendor.failed.has(key))
      )
      if (waiting.length > droppedBy(vendor)) {
        report(
          'flush',
          `${how} ended and ${vendor.kind} still held ${waiting.length} entries, the first ${waiting[0]}`
        )
      }
    }
    const compresses = world.apps.every(({ plan }) => plan.rotation?.compress)
    const left = raw.find(name => disk.files.has(name))
    if (left && compresses && disk.struck === 0) {
      report('flush', `${how} ended before ${left} was compressed`)
    }
    const { late } = app
    const missing = late && records.find(key => !late.delivered.has(key))
    if (missing) {
      report('flush', `${how} ended before the slow log() of ${missing} did`)
    }
  }
}

const stopHooks = (app: App): (() => unknown)[] => {
  const { stop = [] } = (
    app.root as unknown as {
      event: { stop?: { fn: (root: unknown) => unknown }[] }
    }
  ).event
  return stop.map(hook => () => hook.fn(app.root))
}

const flush = async (
  world: World,
  app: App,
  { close = false, timeoutMs }: { close?: boolean; timeoutMs?: number },
  stops = false
): Promise<void> => {
  const limit = stops ? app.options.config?.flushTimeoutMs : timeoutMs
  const how = stops ? 'app.stop()' : `flush(${limit ?? ''})`
  const check = beforeFlush(world, app, how)
  const startedAt = mono()
  for (const vendor of app.vendors) {
    vendor.callers += 1
  }
  await (stops
    ? Promise.all(stopHooks(app).map(stop => stop()))
    : flushLogixlysia(app.options, { close, timeoutMs }))
  for (const vendor of app.vendors) {
    vendor.callers -= 1
  }
  const took = mono() - startedAt
  if (limit !== undefined && took > limit) {
    report('deadline', `${how} took ${took}ms`)
  }
  if (limit === undefined || took < limit) {
    check()
  } else if (limit >= LONG && !app.plan.stuck) {
    report('deadline', `${how} waited ${took}ms for what is not its own`)
  }
}

const play = async (world: World, op: Op): Promise<void> => {
  const app = world.apps[op.app] as App
  const scope = { app, other: world.apps[1], report }
  switch (op.op) {
    case 'visit': {
      return makeVisit(scope, op)
    }
    case 'job': {
      return runJob(scope, op)
    }
    case 'socket': {
      return runSocket(scope, op.calls)
    }
    case 'flush': {
      return flush(world, app, op)
    }
    case 'stop': {
      return flush(world, app, {}, true)
    }
    case 'direct': {
      logDirect(app, op.invalid)
      return
    }
    case 'mood': {
      const vendor = world.vendors[op.vendor]
      if (vendor) {
        vendor.mood = op.mood
      }
      return
    }
    case 'disk': {
      if (op.fault === 'full') {
        disk.free = op.times
        await happens()
        await happens()
        await sleep(20)
        disk.free = Number.POSITIVE_INFINITY
      } else {
        disk.faults.set(op.fault as 'open', op.times)
      }
      return
    }
    case 'sleep': {
      return sleep(op.ms)
    }
    case 'digit': {
      nearNextDigit(op.ticks)
      return
    }
    default: {
      skewClock(-3_600_000)
    }
  }
}

const runLane = async (world: World, ops: Op[], index = 0): Promise<void> => {
  const op = ops[index]
  if (op) {
    await happens()
    await play(world, op)
    await runLane(world, ops, index + 1)
  }
}

/** Everything a request started, and what that started in turn. */
const settleHandled = async (app: App, seen = 0): Promise<void> => {
  await Promise.all(app.handled)
  if (app.handled.length > seen) {
    await settleHandled(app, app.handled.length)
  }
}

const settlePromises = async (app: App, seen = 0): Promise<void> => {
  await Promise.all(app.promises)
  // Elysia's last hooks can still write a line, which hands over a flush.
  await happens()
  await sleep(1)
  if (app.promises.length > seen) {
    await settlePromises(app, app.promises.length)
  }
}

const finish = async (world: World): Promise<void> => {
  const { apps, plan, vendors } = world
  if (plan.end === 'frozen') {
    await Promise.all(apps.map(app => settlePromises(app)))
    // One that gives up at `flushTimeoutMs` ends with what it still holds.
    if (apps.every(app => app.slowestMs < LATE)) {
      for (const app of apps) {
        beforeFlush(world, app, 'waitUntil')()
      }
    }
  } else if (plan.end === 'drain') {
    // No flush: what is queued has to leave on the queue's own timers.
    for (const vendor of vendors) {
      vendor.mood = 'healthy'
    }
    // What a flush leaves at its deadline has to leave as well.
    await Promise.all(apps.map(app => flush(world, app, { timeoutMs: 1 })))
    await sleep(DAY)
    for (const app of apps) {
      const { late } = app
      app.late = undefined
      beforeFlush(world, app, 'an idle day')()
      app.late = late
    }
  }
  const timeoutMs = apps.some(({ plan: own }) => own.stuck) ? LONG : undefined
  const how =
    plan.end === 'close' ? { close: true, timeoutMs: 300 } : { timeoutMs }
  await Promise.all(apps.map(app => flush(world, app, how)))
  for (const vendor of vendors) {
    vendor.mood = 'healthy'
  }
  disk.faults.clear()
  disk.free = Number.POSITIVE_INFINITY
  await Promise.all(
    apps.map(app =>
      flushLogixlysia(app.options, { close: true, timeoutMs: LONG })
    )
  )
  await quiet()
}

const judge = ({ apps, plan, vendors }: World): void => {
  for (const [index, app] of apps.entries()) {
    const where = `app ${index}`
    checkSink(
      report,
      `${where} memory`,
      app,
      app.memory.records.map(record => ({
        key: recordKey(record.message, record.meta),
        level: record.level,
        record,
        text: JSON.stringify([record.message, record.meta, record.timestamp])
      })),
      !plan.ops.some(({ op }) => op === 'digit' || op === 'skew')
    )
    for (const { error } of app.errors) {
      checkText(report, `${where} onError`, String(error), false)
    }
  }
  const lines = printed.filter(({ key }) => key !== '')
  // What went straight to the transports is in no other sink.
  const directs = new Set(
    apps
      .flatMap(app => app.runs.flatMap(run => run.lines))
      .filter(line => Number.isNaN(line.start))
  )
  const isDirect = (line: Line): boolean => directs.has(line)
  const throwing = consoleThrows
  const isUnprinted = (line: Line): boolean =>
    isDirect(line) || (throwing && (line.level === 'ERROR' || !line.sure))
  for (const [index, app] of apps.entries()) {
    checkSink(
      report,
      `app ${index} console`,
      app,
      ownOf(app, lines),
      false,
      isUnprinted
    )
  }
  for (const { key, text } of printed) {
    checkText(
      report,
      'console',
      text,
      key !== '' && apps.every(app => app.plan.autoRedact)
    )
  }
  for (const vendor of vendors) {
    const users = apps.filter(app => app.vendors.includes(vendor))
    checkVendor(report, vendor, handedTo(vendor, apps), users)
  }
  checkFile(report, apps, plan, isDirect)
}

/** A log of an earlier process, close to its limit and maybe cut by a crash. */
const plantOld = ({ apps, oneFile, old, ...rest }: Plan): void => {
  for (const [index, { rotation }] of apps.entries()) {
    const size = (rotation?.maxSize ?? 100) - 50
    if (old !== 'nothing' && size > 0 && !(oneFile && index > 0)) {
      const text = OLD.repeat(size).slice(0, size - 1)
      const live = liveFile({ apps, old, oneFile, ...rest }, index)
      plant(live, text + (old === 'torn' ? 'o' : '\n'))
    }
  }
}

/** Plays a plan from a clean slate and returns what went wrong. */
export const playPlan = async (plan: Plan): Promise<Failure[]> => {
  failures = []
  printed = []
  resetClock(plan.seed)
  resetDisk()
  plantOld(plan)
  resetVendors()
  resetRuns()
  consoleThrows = plan.apps.some(({ silent }) => silent)
  const hostile = (): unknown =>
    plan.hooksFail ? Promise.reject(new Error('hostile hook')) : undefined
  const vendors = plan.vendors.map(({ kind, mood, options }, index) => {
    const vendor = makeVendor(kind, options, plan.seed * 31 + index, {
      onDropped: hostile,
      onError: error => {
        checkText(report, `${kind} onError`, String(error), false)
        return hostile()
      }
    })
    vendor.mood = mood
    // Every line of a frozen function hands over a flush, which may send.
    vendor.callers = plan.end === 'frozen' ? 1 : 0
    return vendor
  })
  const run = async (): Promise<void> => {
    const apps = plan.apps.map((_, index) => makeApp(plan, index, vendors))
    const world = { apps, plan, vendors }
    const lanes = [0, 1, 2, 3].map(lane =>
      plan.ops.filter(op => op.lane === lane)
    )
    await Promise.all(lanes.map(ops => runLane(world, ops)))
    await Promise.all(apps.map(app => settleHandled(app)))
    await finish(world)
    judge(world)
  }
  try {
    await drive(run())
  } catch (error) {
    crash(error)
  }
  return failures
}
