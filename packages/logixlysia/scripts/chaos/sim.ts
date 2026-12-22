import type { FileHandle } from 'node:fs/promises'

/**
 * One process, one virtual clock. `install` must run before anything from src
 * is imported: src binds `open` by name from `node:fs/promises`, and Bun
 * copies a builtin's exports the first time it is imported.
 *
 * File I/O and gzip run for real on a temp directory. How long they take is
 * drawn from the seed and the clock waits for them, so a replay differs only
 * in which of two files finishes first inside one virtual millisecond.
 */
const fs = process.getBuiltinModule('node:fs')

const QUIET_TURNS = 5
const MAX_IO_MS = 20_000
const MAX_FIRED = 200_000
const MAX_TIMER_MS = 2_147_483_647
const LEHMER_PRIME = 2_147_483_647
const LEHMER_FACTOR = 48_271

const real = {
  Date,
  immediate: setImmediate,
  log: console.log,
  setTimeout
}

const STUCK = 'StuckError'

const stuckError = (message: string): Error =>
  Object.assign(new Error(message), { name: STUCK })

/** Whether the driver gave up with work still running, which a later seed would feel. */
export const isStuck = (error: unknown): boolean =>
  error instanceof Error && error.name === STUCK

/** Prints past the captured console. */
export const print = (line: string): void => real.log(line)

export class Rng {
  private state: number
  constructor(seed: number) {
    this.state = ((seed * 7_368_787 + 1) % (LEHMER_PRIME - 1)) + 1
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

interface Timer {
  at: number
  every?: number
  fn: () => void
  id: number
}

/** What the disk does wrong, and how many times it still will. */
interface DiskFaults {
  gzip: number
  mkdir: number
  rename: number
  short: number
  slowMs: number
  write: number
}

const healthyDisk = (): DiskFaults => ({
  gzip: 0,
  mkdir: 0,
  rename: 0,
  short: 0,
  slowMs: 0,
  write: 0
})

const state = {
  births: new Map<number, number>(),
  disk: healthyDisk(),
  fired: 0,
  /** Who waits for the moment nothing can run before the clock moves. */
  idlers: [] as (() => void)[],
  io: 0,
  nanos: 0n,
  nextId: 1,
  now: 0,
  onConsole: (_method: string, _line: string): void => undefined,
  /** Faults that belong to the world and to the vendors draw from one stream. */
  rng: new Rng(0),
  started: 0,
  ticks: 0n,
  timers: new Map<number, Timer>(),
  /** Goes on with the run once no I/O is left. */
  wake: undefined as (() => void) | undefined
}

/** Where a callback has to be given and has nothing to do. */
export const ignore = (): void => {
  // Nothing.
}

export const forever = (): Promise<never> =>
  Promise.withResolvers<never>().promise

export const now = (): number => state.now
export const disk = (): DiskFaults => state.disk

const later = (fn: () => void, ms = 0, every?: number): object => {
  const id = state.nextId
  state.nextId += 1
  // As the real one: a delay it cannot hold runs after 1 ms.
  const delay = ms >= 1 && ms <= MAX_TIMER_MS ? Math.ceil(ms) : 1
  state.timers.set(id, { at: state.now + delay, every, fn, id })
  const timer = {
    [Symbol.toPrimitive]: () => id,
    hasRef: () => true,
    id,
    ref: () => timer,
    unref: () => timer
  }
  return timer
}

const cancel = (timer?: { id: number } | number): void => {
  state.timers.delete(typeof timer === 'object' ? timer.id : Number(timer))
}

export const sleep = (ms: number): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  later(resolve, ms)
  return promise
}

/** Resolves once everything due at this instant has run; takes no virtual time. */
export const idle = (): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  state.idlers.push(resolve)
  return promise
}

export const inOrder = async <T>(
  items: readonly T[],
  step: (item: T) => unknown,
  index = 0
): Promise<void> => {
  if (index < items.length) {
    await step(items[index] as T)
    await inOrder(items, step, index + 1)
  }
}

const fireNext = (): boolean => {
  let next: Timer | undefined
  for (const timer of state.timers.values()) {
    if (next === undefined || timer.at < next.at) {
      next = timer
    }
  }
  if (next === undefined) {
    return false
  }
  state.now = Math.max(state.now, next.at)
  state.fired += 1
  if (next.every === undefined) {
    state.timers.delete(next.id)
  } else {
    next.at += next.every
  }
  next.fn()
  return true
}

/**
 * Runs `work` to its end. The clock moves to the next timer only once nothing
 * is left to run without it: microtasks, immediates and real I/O.
 */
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
      timer.close()
    }
  }
  let quiet = 0
  const step = (): void => {
    if (state.io > 0) {
      quiet = 0
      state.wake = step
      return
    }
    quiet += 1
    if (quiet >= QUIET_TURNS && !settled) {
      quiet = 0
      const idlers = state.idlers.splice(0)
      for (const resolveIdle of idlers) {
        resolveIdle()
      }
      if (state.fired > MAX_FIRED) {
        reject(stuckError(`livelock: ${MAX_FIRED} timers fired`))
        return
      }
      if (idlers.length === 0 && !fireNext()) {
        reject(stuckError('stuck: work is pending and no timer is left'))
        return
      }
    }
    if (!settled) {
      real.immediate(step)
    }
  }
  // In real time, since the clock stands still for a file that never closes.
  const timer = real.setTimeout(() => {
    reject(
      stuckError(
        `stuck: a seed ran ${MAX_IO_MS}ms, with ${state.io} file operations open`
      )
    )
  }, MAX_IO_MS)
  watch()
  step()
  return promise
}

const spend = (fault: Exclude<keyof DiskFaults, 'slowMs'>): void => {
  if (state.disk[fault] > 0) {
    state.disk[fault] -= 1
    throw Object.assign(new Error(`ENOSPC: simulated ${fault} failure`), {
      code: 'ENOSPC'
    })
  }
}

const endIo = (): void => {
  state.io -= 1
  if (state.io === 0 && state.wake) {
    real.immediate(state.wake)
    state.wake = undefined
  }
}

/** Real I/O: the seed says how long it takes, and the clock waits for it. */
const io = async <T>(work: () => Promise<T>): Promise<T> => {
  if (state.disk.slowMs > 0) {
    await sleep(state.rng.int(1, state.disk.slowMs))
  }
  state.io += 1
  try {
    return await work()
  } finally {
    endIo()
  }
}

type AnyFn = (this: unknown, ...args: never[]) => unknown
type Method = (self: unknown, args: unknown[]) => unknown

const patch = (
  target: object,
  name: string,
  wrap: (original: Method) => Method
): void => {
  const original = Reflect.get(target, name) as AnyFn
  const wrapped = wrap((self, args) => Reflect.apply(original, self, args))
  Reflect.set(
    target,
    name,
    function patched(this: unknown, ...args: unknown[]) {
      return wrapped(this, args)
    }
  )
}

const pass =
  (original: Method): Method =>
  (self, args) =>
    io(async () => await original(self, args))

const stamp = async (handle: unknown): Promise<void> => {
  await (handle as FileHandle).utimes(state.now / 1000, state.now / 1000)
}

const patchDisk = async (): Promise<void> => {
  const { promises } = fs
  const gzipTargets = new WeakSet<object>()
  const streaming = new WeakSet<object>()
  for (const name of ['readdir', 'rm', 'stat', 'utimes']) {
    patch(promises, name, pass)
  }
  patch(promises, 'mkdir', original => (self, args) => {
    spend('mkdir')
    return pass(original)(self, args)
  })
  patch(promises, 'rename', original => (self, args) => {
    spend('rename')
    return pass(original)(self, args)
  })
  patch(promises, 'open', original => async (self, args) => {
    if (String(args[0]).endsWith('.gz')) {
      spend('gzip')
    }
    const handle = (await pass(original)(self, args)) as object
    if (String(args[0]).endsWith('.gz')) {
      // zlib works off this thread, so the clock stands still until the
      // archive is closed.
      state.io += 1
      gzipTargets.add(handle)
      streaming.add(handle)
    }
    return handle
  })

  const probe = await fs.promises.open(process.execPath, 'r')
  const handles = Object.getPrototypeOf(probe) as object
  await probe.close()
  patch(handles, 'write', original => async (self, args) => {
    spend('write')
    const [buffer, offset, length] = args as [Buffer, number, number]
    const short = state.disk.short > 0 && length > 1
    state.disk.short -= short ? 1 : 0
    const write = async (): Promise<unknown> => {
      const result = await original(self, [
        buffer,
        offset,
        short ? Math.floor(length / 2) : length
      ])
      await stamp(self)
      return result
    }
    // A slow disk waits on the clock, which an open archive holds still.
    return await (gzipTargets.has(self as object) ? write() : io(write))
  })
  patch(handles, 'stat', original => async (self, args) => {
    const stat = (await pass(original)(self, args)) as {
      birthtimeMs: number
      ino: number
      size: number
    }
    // An inode number is used again after a delete, so a new file starts over.
    if (stat.size === 0 || !state.births.has(stat.ino)) {
      state.births.set(stat.ino, state.now)
    }
    stat.birthtimeMs = state.births.get(stat.ino) ?? state.now
    return stat
  })
  // Never slowed: a stream reads through it while it holds the clock still.
  patch(handles, 'read', original => async (self, args) => {
    state.io += 1
    try {
      return await original(self, args)
    } finally {
      endIo()
    }
  })
  patch(handles, 'createReadStream', original => (self, args) => {
    state.io += 1
    streaming.add(self as object)
    return original(self, args)
  })
  patch(handles, 'close', original => async (self, args) => {
    const handle = self as object
    if (!streaming.has(handle)) {
      return await pass(original)(self, args)
    }
    try {
      if (gzipTargets.has(handle)) {
        await stamp(handle)
      }
      return await original(self, args)
    } finally {
      if (streaming.delete(handle)) {
        endIo()
      }
    }
  })
}

const VirtualDate = new Proxy(Date, {
  construct: (target, args, newTarget) =>
    Reflect.construct(
      target,
      args.length === 0 ? [state.now] : args,
      newTarget === VirtualDate ? target : newTarget
    ),
  get: (target, key) =>
    key === 'now' ? () => state.now : Reflect.get(target, key)
}) as DateConstructor

const timeoutSignal = (ms: number): AbortSignal => {
  const controller = new AbortController()
  later(() => {
    controller.abort(new DOMException('timed out', 'TimeoutError'))
  }, ms)
  return controller.signal
}

const uuid = (): string => {
  const hex = Array.from({ length: 32 }, () =>
    state.rng.int(0, 15).toString(16)
  ).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`
}

const hrtime = (): bigint => {
  // Never the same twice: rotated files are named after it.
  state.ticks += 1n
  return (
    state.nanos + state.ticks + BigInt(state.now - state.started) * 1_000_000n
  )
}

/**
 * Moves the monotonic clock forward, while nothing is being timed, to where it
 * is about to gain a digit: rotated files are ordered by it.
 */
export const nearNextDigit = (ticks: number): void => {
  state.nanos += 10n ** 15n - hrtime() - BigInt(ticks)
}

export const install = async (): Promise<void> => {
  await patchDisk()
  Object.assign(globalThis, {
    Date: VirtualDate,
    clearInterval: cancel,
    clearTimeout: cancel,
    setInterval: (fn: () => void, ms?: number) => later(fn, ms, ms ?? 1),
    setTimeout: (
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => later(() => fn(...args), ms)
  })
  Math.random = () => state.rng.next()
  AbortSignal.timeout = timeoutSignal
  crypto.randomUUID = uuid as typeof crypto.randomUUID
  performance.now = () => state.now - state.started + 1
  process.hrtime.bigint = hrtime
  for (const method of ['debug', 'error', 'info', 'log', 'warn'] as const) {
    console[method] = (...args: unknown[]) =>
      state.onConsole(method, args.map(String).join(' '))
  }
}

/** Starts a seed: its own random stream, its own day, an empty clock. */
export const reset = (
  seed: number,
  onConsole: (method: string, line: string) => void
): Rng => {
  const rng = new Rng(seed)
  state.births.clear()
  state.disk = healthyDisk()
  state.fired = 0
  state.idlers = []
  state.io = 0
  state.wake = undefined
  // A day apart, so a report src limits by time is not limited by a seed that
  // ran before this one.
  state.now = real.Date.UTC(2026, 0, 1) + seed * 86_400_000
  state.started = state.now
  state.ticks = 0n
  state.nanos = 10n ** 14n
  state.onConsole = onConsole
  state.rng = rng
  state.timers.clear()
  return rng
}
