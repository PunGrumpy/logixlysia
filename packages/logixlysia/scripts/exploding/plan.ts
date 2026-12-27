export const CONCURRENCY = 200

/** The answer each kind of failing request gets, with the plugin or without. */
export const KINDS = [
  { method: 'GET', name: 'declined', status: 402 },
  { method: 'GET', name: 'crash', status: 500 },
  { method: 'GET', name: 'fanout', status: 500 },
  { method: 'POST', name: 'signup', status: 422 }
] as const

export interface ServerReport {
  consoleLines: number
  cpuMicros: number
  dropped: number
  port: number
  sinkErrors: string[]
}

export interface ClientReport {
  /** For each kind the distinct bodies, with the number of the request cut out. */
  bodies: Record<string, string[]>
  cpuMicros: number
  /** For each kind and status how many answers came. */
  counts: Record<string, number>
  /** In milliseconds, one for each measured request. */
  latencies: number[]
  wallMicros: number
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

export const times = (
  count: number,
  step: (index: number) => unknown
): Promise<void> =>
  inOrder(
    Array.from({ length: count }, (_, index) => index),
    step
  )
