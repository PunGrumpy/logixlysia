/**
 * One process on virtual time, where the seed picks what happens next.
 *
 * Whatever the outside world decides the moment of (a vendor's answer, a disk
 * operation, a client's next move) is an event that waits in `events`. Timers
 * keep their own order, as in a real event loop, and immediates keep theirs.
 * Each turn the seed takes one of all events, the first timer or the first
 * immediate, so any order a real machine could produce can come up.
 */
export const DAY = 86_400_000
const EPOCH = Date.UTC(2026, 0, 1)
/** Turns of the real event loop after which nothing of ours still runs. */
const QUIET_TURNS = 3
const MAX_STEPS = 60_000
const MAX_DELAY = 2_147_483_647
/** How long the outside world can keep anyone waiting for one event. */
const SLOWEST_MS = 3000
/** When Elysia drops what it read from handlers' sources. */
const ELYSIA_CACHE_MS = 295_000
const NANOS = 1_000_000n
/** Digits of the monotonic clock at the start of a play. */
const FIRST_DIGITS = 15
const LEHMER_PRIME = 2_147_483_647
const LEHMER_FACTOR = 48_271

const RealDate = Date
const realImmediate = setImmediate

export class Rng {
  private state: number
  constructor(seed: number) {
    this.state = ((Math.abs(seed) * 7919 + 17) % (LEHMER_PRIME - 1)) + 1
    this.next()
    this.next()
  }
  next(): number {
    this.state = (this.state * LEHMER_FACTOR) % LEHMER_PRIME
    return (this.state - 1) / (LEHMER_PRIME - 1)
  }
  chance(p: number): boolean {
    return this.next() < p
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1))
  }
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)] as T
  }
}

interface Ready {
  priority: number
  run: () => void
}
interface Event extends Ready {
  since: number
}
interface Timer extends Ready {
  at: number
  id: number
}

const state = {
  events: [] as Event[],
  idle: [] as (() => void)[],
  immediates: [] as Ready[],
  mono: 0,
  nanos: 0n,
  nextId: 1,
  /** Share of turns that ignore the priorities. */
  noise: 0,
  /** Share of events that take time; with none, much happens in one tick. */
  pace: 0,
  plays: 0,
  /** What the app draws from, so that it cannot shift the order of events. */
  random: new Rng(0),
  rng: new Rng(0),
  skew: 0,
  steps: 0,
  ticks: 0n,
  timers: new Map<number, Timer>()
}

export const mono = (): number => state.mono
/** How many picks were made: what shares one ran without a pause. */
export const picks = (): number => state.steps
const wall = (): number => EPOCH + state.mono + state.skew
/** Moves the wall clock alone, as an NTP step does. */
export const skewClock = (ms: number): void => {
  state.skew += ms
}

const ready = (run: () => void): Ready => ({
  priority: state.rng.next(),
  run
})

/** Resolves when the seed says so: the outside world has answered. */
export const happens = (): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  state.events.push({ ...ready(resolve), since: state.mono })
  return promise
}

/** Resolves once no event, immediate or timer is left. */
export const quiet = (): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  state.idle.push(resolve)
  return promise
}

const addTimer = (run: () => void, ms = 0): object => {
  const id = state.nextId
  state.nextId += 1
  const delay = ms >= 1 && ms <= MAX_DELAY ? Math.ceil(ms) : 1
  // Elysia arms this one or not by what earlier plays left in its cache.
  if (delay !== ELYSIA_CACHE_MS) {
    state.timers.set(id, { ...ready(run), at: state.mono + delay, id })
  }
  const timer = {
    [Symbol.toPrimitive]: () => id,
    hasRef: () => true,
    id,
    ref: () => timer,
    unref: () => timer
  }
  return timer
}

const clearTimer = (timer?: { id: number } | number): void => {
  state.timers.delete(typeof timer === 'object' ? timer.id : Number(timer))
}

export const sleep = (ms: number): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  addTimer(resolve, ms)
  return promise
}

const firstTimer = (): Timer | undefined => {
  let first: Timer | undefined
  for (const timer of state.timers.values()) {
    if (first === undefined || timer.at < first.at) {
      first = timer
    }
  }
  return first
}

const take = <T>(from: T[], item: T): void => {
  from.splice(from.indexOf(item), 1)
}

const highest = (choices: Ready[]): Ready | undefined => {
  let [best] = choices
  for (const choice of choices) {
    if (best === undefined || choice.priority > best.priority) {
      best = choice
    }
  }
  return best
}

/** Runs the one thing the seed picks; `false` when nothing is left. */
const step = (): boolean => {
  const { events, rng } = state
  const timer = firstTimer()
  const [immediate] = state.immediates
  const choices: Ready[] = [...events]
  if (immediate) {
    choices.push(immediate)
  }
  // Events are in the order they began, so the first has waited longest. An
  // event loop never sleeps until a timer while an immediate is left.
  const latest = immediate
    ? state.mono
    : (events[0]?.since ?? Number.MAX_VALUE) + SLOWEST_MS
  if (timer && timer.at <= latest) {
    choices.push(timer)
  }
  // Priorities starve some events for long, which a fair pick never does.
  const chosen = rng.chance(state.noise) ? rng.pick(choices) : highest(choices)
  if (chosen === undefined) {
    return false
  }
  if (timer && chosen === timer) {
    state.mono = Math.max(state.mono, timer.at)
    state.timers.delete(timer.id)
  } else if (chosen === immediate) {
    take(state.immediates, immediate)
  } else {
    take(events, chosen as Event)
    // Never past a timer that is due: time an event took cannot hide it.
    const elapsed = rng.chance(state.pace) ? rng.int(1, 40) : 0
    const due = timer ? Math.max(timer.at, state.mono) : Number.MAX_VALUE
    state.mono = Math.min(state.mono + elapsed, due)
  }
  state.steps += 1
  chosen.run()
  return true
}

/** Runs `work` to its end, one pick at a time. */
export const drive = (work: Promise<void>): Promise<void> => {
  const { promise, reject, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  let settled = false
  const watch = async (): Promise<void> => {
    try {
      await work
      resolve()
    } catch (error) {
      reject(error)
    } finally {
      settled = true
    }
  }
  let turns = 0
  const turn = (): void => {
    if (settled) {
      return
    }
    turns += 1
    if (turns >= QUIET_TURNS) {
      turns = 0
      if (state.steps > MAX_STEPS) {
        reject(new Error(`livelock: more than ${MAX_STEPS} steps`))
        return
      }
      if (!step()) {
        const waiting = state.idle.splice(0)
        if (waiting.length === 0) {
          reject(new Error('hung: work is pending and nothing can end it'))
          return
        }
        for (const wake of waiting) {
          wake()
        }
      }
    }
    realImmediate(turn)
  }
  watch()
  turn()
  return promise
}

const VirtualDate = new Proxy(RealDate, {
  construct: (target, args, newTarget) =>
    Reflect.construct(
      target,
      args.length === 0 ? [wall()] : args,
      newTarget === VirtualDate ? target : newTarget
    ),
  get: (target, key) => (key === 'now' ? wall : Reflect.get(target, key))
}) as DateConstructor

const hrtime = (): bigint => {
  // Never the same twice: a rotated file is named after it.
  state.ticks += 1n
  return state.nanos + state.ticks + BigInt(state.mono) * NANOS
}

/** Puts the monotonic clock `ticks` before it gains a digit. */
export const nearNextDigit = (ticks: number): void => {
  const next = 10n ** BigInt(FIRST_DIGITS)
  if (hrtime() < next - BigInt(ticks)) {
    state.nanos += next - hrtime() - BigInt(ticks)
  }
}

const uuid = (): string => {
  const hex = Array.from({ length: 32 }, () =>
    state.random.int(0, 15).toString(16)
  ).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`
}

/** Has to run before anything from `src` is imported. */
export const installClock = (): void => {
  Object.assign(globalThis, {
    Date: VirtualDate,
    clearTimeout: clearTimer,
    setImmediate: (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
      state.immediates.push(ready(() => fn(...args)))
    },
    setTimeout: (
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => addTimer(() => fn(...args), ms)
  })
  AbortSignal.timeout = ms => {
    const controller = new AbortController()
    addTimer(
      () => controller.abort(new DOMException('timed out', 'TimeoutError')),
      ms
    )
    return controller.signal
  }
  Math.random = () => state.random.next()
  crypto.randomUUID = uuid as typeof crypto.randomUUID
  performance.now = () => state.mono
  process.hrtime.bigint = hrtime
}

/** Starts a play: its own random stream and an empty clock, days later. */
export const resetClock = (seed: number): void => {
  state.plays += 1
  state.mono = state.plays * 10 * DAY
  state.nanos = 10n ** BigInt(FIRST_DIGITS - 1) - BigInt(state.mono) * NANOS
  state.random = new Rng(seed + 500_009)
  state.rng = new Rng(seed)
  state.noise = state.rng.pick([0.05, 0.3, 1])
  state.pace = state.rng.pick([0, 0.4])
  state.skew = 0
  state.steps = 0
  state.ticks = 0n
  state.events = []
  state.idle = []
  state.immediates = []
  state.timers.clear()
}
