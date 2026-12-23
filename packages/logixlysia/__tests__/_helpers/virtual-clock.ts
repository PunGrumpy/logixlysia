interface Timer {
  at: number
  run: () => void
}

export interface VirtualClock {
  /** Moves on by `ms`, running each timer when it is due; `onMove` runs before every move. */
  advance: (ms: number, onMove: () => void) => Promise<void>
  now: () => number
  restore: () => void
  /** Lets everything that waits for no timer run. */
  settle: () => Promise<void>
}

const settle = (): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  setImmediate(resolve)
  return promise
}

/** Replaces the timers and both clocks, so that hours pass in a millisecond. */
export const virtualClock = (): VirtualClock => {
  const { clearTimeout, setTimeout } = globalThis
  const dateNow = Date.now
  const { now: performanceNow } = performance
  const { timeout } = AbortSignal
  const timers = new Set<Timer>()
  let now = 10_000

  const set = (run: () => void, ms = 0): object => {
    const timer = { at: now + ms, run }
    timers.add(timer)
    return Object.assign(timer, { ref: () => timer, unref: () => timer })
  }
  const clear = (timer: Timer): void => {
    timers.delete(timer)
  }
  globalThis.setTimeout = set as unknown as typeof setTimeout
  globalThis.clearTimeout = clear as unknown as typeof clearTimeout
  performance.now = () => now
  Date.now = () => 1_790_000_000_000 + now
  AbortSignal.timeout = () => new AbortController().signal

  const moveTo = async (end: number, onMove: () => void): Promise<void> => {
    await settle()
    const [next] = [...timers].toSorted((a, b) => a.at - b.at)
    const runs = next !== undefined && next.at <= end
    const target = Math.max(now, runs ? next.at : end)
    if (target > now) {
      // The last moment before it, when what this timer does is still undone.
      now = target - 0.001
      onMove()
      now = target
    }
    if (runs) {
      timers.delete(next)
      next.run()
      await moveTo(end, onMove)
    }
  }

  return {
    advance: (ms, onMove) => moveTo(now + ms, onMove),
    now: () => now,
    restore: () => {
      Object.assign(globalThis, { clearTimeout, setTimeout })
      performance.now = performanceNow
      Date.now = dateNow
      AbortSignal.timeout = timeout
    },
    settle
  }
}
