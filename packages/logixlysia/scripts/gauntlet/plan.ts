import type { LogLevel } from '../../src/interfaces'
import { KEPT, ODD, SECRETS, THROWN } from './payload'
import { Rng } from './sim'
import { KINDS, MOODS } from './vendor'
import type { Mood, VendorOptions } from './vendor'

/** Everything a seed does, as plain data: what is printed is what is played. */

const LEVELS: readonly LogLevel[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR']

export const ENDS = [
  'json',
  'created',
  'status',
  'response',
  'throwError',
  'throwHttp',
  'throwResponse',
  'throwStatus',
  'redirect',
  'generator',
  'events',
  'headersObject',
  'headersInstance',
  'file'
] as const
export type End = (typeof ENDS)[number]

export interface Step {
  do: 'als' | 'fork' | 'forward' | 'log' | 'merge' | 'wait'
  kept?: number
  level?: LogLevel
  odd?: string
  secret?: string
}

export interface Visit {
  /** Aborts after this many chunks, or before the answer at -1. */
  abortAt?: number
  /** What the stream does after its chunks. */
  chunks: number
  discard: boolean
  end: End
  head: boolean
  hidden: boolean
  op: 'visit'
  /** Handles the same `Request` this many times. */
  repeat: number
  route: 'body' | 'none' | 'quiet' | 'r' | 'skip'
  steps: Step[]
  thrown?: string
  /** Merges the field the tail rule keeps a request for. */
  vip: boolean
}

export type Op = { app: number; lane: number } & (
  | Visit
  | { calls: ('fail' | 'failLater' | 'later' | 'ok')[]; op: 'socket' }
  | { close: boolean; op: 'flush'; timeoutMs?: number }
  | { fails: boolean; op: 'job'; steps: Step[] }
  | { fault: string; op: 'disk'; times: number }
  | { invalid: boolean; op: 'direct' }
  | { mood: Mood; op: 'mood'; vendor: number }
  | { ms: number; op: 'sleep' }
  | { op: 'digit'; ticks: number }
  | { op: 'skew' | 'stop' }
)

export interface AppPlan {
  aot: boolean
  autoRedact: boolean
  fileFormat: 'json' | 'text'
  hostile: ('late' | 'minLevel' | 'number' | 'rejects' | 'throws' | 'time')[]
  json: boolean
  levels?: LogLevel[]
  requestId: boolean
  rotation?: {
    compress: boolean
    interval?: string
    maxFiles?: number
    maxSize: number
  }
  sampling?: { rate: number; tail: boolean }
  /** No `onError`, and a console whose `error` throws. */
  silent: boolean
  /** One transport whose calls never end. */
  stuck: boolean
  storage: boolean
  vendors: number[]
}

export interface Plan {
  apps: AppPlan[]
  diskFails: boolean
  end: 'close' | 'drain' | 'flush' | 'frozen'
  hooksFail: boolean
  /** What the log file already holds when the process starts. */
  old: 'nothing' | 'torn' | 'whole'
  /** The second app writes the first one's log file, through a symlink. */
  oneFile: boolean
  ops: Op[]
  seed: number
  vendors: { kind: string; mood: Mood; options: VendorOptions }[]
}

const stepsFor = (rng: Rng, app: AppPlan, forwards: boolean): Step[] =>
  Array.from({ length: rng.int(0, 5) }, () => {
    const kinds: Step['do'][] = ['log', 'log', 'log', 'merge', 'wait']
    if (forwards) {
      kinds.push('fork', 'fork', 'forward')
    }
    if (app.storage) {
      kinds.push('als')
    }
    const step: Step = { do: rng.pick(kinds) }
    if (step.do === 'log' || step.do === 'als') {
      step.level = rng.pick(LEVELS)
      if (app.autoRedact && rng.chance(0.6)) {
        step.secret = rng.pick(Object.keys(SECRETS))
      } else if (app.autoRedact && rng.chance(0.4)) {
        step.kept = rng.int(0, KEPT.length - 1)
      } else if (rng.chance(0.4)) {
        step.odd = rng.pick(Object.keys(ODD))
      }
    }
    return step
  })

/**
 * Without `aot` the plugin sees no stream to its end and no missing file, and
 * Elysia itself answers a thrown `status()` with a 500.
 */
const NEEDS_AOT = new Set<End>([
  'events',
  'file',
  'generator',
  'redirect',
  'throwStatus'
])

const visit = (rng: Rng, app: AppPlan, forwards: boolean): Visit => {
  const ends = app.aot ? ENDS : ENDS.filter(end => !NEEDS_AOT.has(end))
  const end = rng.pick(ends)
  const streams = end === 'events' || end === 'generator'
  const route = rng.pick([
    'r',
    'r',
    'r',
    'r',
    'r',
    'r',
    'quiet',
    'skip',
    'none',
    'body'
  ] as const)
  const names = Object.keys(THROWN).filter(
    // `throw undefined` in a handler reads as no error to Elysia.
    name =>
      (streams || name !== 'undefined') && (app.autoRedact || name !== 'secret')
  )
  const throws =
    end === 'throwError' || end === 'redirect' || (streams && rng.chance(0.4))
  const chunks = rng.int(streams && throws ? 1 : 0, 4)
  return {
    abortAt: streams && rng.chance(0.4) ? rng.int(-1, 3) : undefined,
    chunks,
    discard: rng.chance(0.08),
    end,
    head: streams && rng.chance(0.15),
    hidden: rng.chance(0.15),
    op: 'visit',
    repeat: rng.chance(0.12) && route !== 'none' ? 2 : 1,
    route,
    steps: stepsFor(rng, app, forwards),
    thrown: throws ? rng.pick(names) : undefined,
    vip: rng.chance(0.2)
  }
}

const FAULTS = [
  'close',
  'full',
  'full',
  'full',
  'mkdir',
  'open',
  'readdir',
  'rename',
  'stat'
] as const

const opFor = (rng: Rng, plan: Plan, frozen: boolean): Op => {
  const app = rng.int(0, plan.apps.length - 1)
  const own = plan.apps[app] as AppPlan
  const base = { app, lane: rng.int(0, 3) }
  const roll = rng.next()
  if (roll < 0.62 || frozen) {
    return { ...base, ...visit(rng, own, app === 0) }
  }
  if (roll < 0.67) {
    return {
      ...base,
      fails: rng.chance(0.3),
      op: 'job',
      steps: stepsFor(rng, own, false)
    }
  }
  if (roll < 0.71) {
    const calls = Array.from({ length: rng.int(0, 4) }, () =>
      rng.pick(['ok', 'later', 'fail', 'failLater'] as const)
    )
    return { ...base, calls, op: 'socket' }
  }
  if (roll < 0.78) {
    const stuck = plan.apps.some(one => one.stuck)
    const timeoutMs =
      stuck || rng.chance(0.5) ? rng.pick([0, 1, 50, 2000, 600_000]) : undefined
    return { ...base, close: rng.chance(0.15), op: 'flush', timeoutMs }
  }
  if (roll < 0.8) {
    return { ...base, op: 'stop' }
  }
  if (roll < 0.83) {
    return { ...base, invalid: rng.chance(0.4), op: 'direct' }
  }
  if (roll < 0.89) {
    const vendor = rng.int(0, plan.vendors.length - 1)
    return { ...base, mood: rng.pick(MOODS), op: 'mood', vendor }
  }
  if (roll < 0.95 && plan.diskFails) {
    const fault = rng.pick(FAULTS)
    // For a full disk, the bytes that still fit.
    const times = fault === 'full' ? rng.int(1, 900) : rng.int(1, 2)
    return { ...base, fault, op: 'disk', times }
  }
  if (roll < 0.98) {
    return rng.chance(0.8)
      ? { ...base, op: 'digit', ticks: rng.int(1, 60) }
      : { ...base, op: 'skew' }
  }
  const ms = rng.pick([1, 30, 700, 2000, 6000, 40_000, 3_700_000])
  return { ...base, ms, op: 'sleep' }
}

const appFor = (rng: Rng, vendors: number, calm: boolean): AppPlan => {
  const storage = rng.chance(0.4)
  return {
    aot: rng.chance(0.85),
    autoRedact: rng.chance(0.6),
    fileFormat: rng.pick(['json', 'text']),
    hostile: (
      ['late', 'minLevel', 'number', 'rejects', 'throws', 'time'] as const
    ).filter(() => rng.chance(0.12)),
    json: rng.chance(0.5),
    levels: rng.chance(0.1) ? ['WARNING', 'ERROR'] : undefined,
    requestId: rng.chance(0.6),
    rotation: rng.chance(0.6)
      ? {
          compress: rng.chance(0.5),
          interval: rng.chance(0.2) ? '1h' : undefined,
          maxFiles: rng.chance(0.5) ? rng.int(1, 4) : undefined,
          maxSize: rng.pick([1, 200, 600, 3000])
        }
      : undefined,
    sampling: rng.chance(0.25)
      ? { rate: rng.pick([0, 0, 50]), tail: rng.chance(0.8) }
      : undefined,
    silent: !calm && rng.chance(0.06),
    storage,
    stuck: !calm && rng.chance(0.06),
    vendors: Array.from({ length: vendors }, (_, index) => index).filter(() =>
      rng.chance(0.75)
    )
  }
}

export const planFor = (seed: number): Plan => {
  const rng = new Rng(seed)
  const end = rng.pick(['close', 'drain', 'flush', 'frozen'] as const)
  const frozen = end === 'frozen'
  const kinds = Object.keys(KINDS)
  const vendors = Array.from({ length: rng.int(1, 3) }, () => {
    const [kind = ''] = kinds.splice(rng.int(0, kinds.length - 1), 1)
    const maxBatchSize = rng.pick([1, 2, 5, 20])
    return {
      kind,
      mood: rng.chance(0.5) ? ('healthy' as const) : rng.pick(MOODS),
      options: {
        // Only what `waitUntil` was handed may send for a frozen function.
        flushIntervalMs: frozen ? 2_000_000_000 : rng.pick([0, 10, 500, 2000]),
        maxBatchSize,
        maxConcurrentRequests: rng.pick([1, 1, 2, 4]),
        maxEntriesPerRequest: rng.pick([1, 3, 500]),
        maxPendingBatches: rng.pick([1, 4, 32]),
        minLevel: rng.chance(0.15) ? ('WARNING' as const) : undefined,
        retries: rng.int(0, 2),
        timeout: rng.pick([100, 5000])
      }
    }
  })
  const apps = Array.from({ length: rng.pick([1, 1, 2]) }, () =>
    appFor(rng, vendors.length, frozen)
  )
  const plan: Plan = {
    apps,
    // A silent app has nobody to tell of a line it could not write.
    diskFails: rng.chance(0.6) && !apps.some(({ silent }) => silent),
    end,
    hooksFail: rng.chance(0.15),
    old: rng.pick(['nothing', 'torn', 'whole'] as const),
    oneFile: rng.chance(0.5),
    ops: [],
    seed,
    vendors
  }
  const count = rng.int(6, 40)
  plan.ops = Array.from({ length: count }, () => opFor(rng, plan, frozen))
  return plan
}
