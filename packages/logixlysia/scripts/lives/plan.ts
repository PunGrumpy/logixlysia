import type { LogLevel } from '../../src/interfaces'

export type Json = ReturnType<typeof JSON.parse>
export const SECRET = 'Vq8wombatRz'
export const safe = <T>(work: () => T): T | undefined => {
  try {
    return work()
  } catch {
    // The caller judges what is missing.
  }
}
const words = (text: string): string[] => text.split(' ')
const ADAPTERS = words(
  'axiom betterstack clickhouse datadog hyperdx loki otlp posthog posthoglogs sentry'
)
const OUTS = words(
  'text text body assign response throw throw throwstatus throwresponse assign gen genthrow gennull sse cut redirect'
)
const REPLIES = [
  'ok/ok/ok/slow/429 ok/503 500 ok/503 refuse 429 ok/400 ok/307 ok/part ok',
  '413 ok/413 400 ok/413 307 ok/slow 413 503 ok/refuse ok/hang ok/unread ok'
].flatMap(row => row.split('/'))
const DEATHS = words('idle exit SIGTERM SIGKILL exit idle SIGTERM SIGINT')
const FAULTS = words('none disk clock none none removed disk')
const LEVELS: LogLevel[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR']
/** Hashes a counter, so a seed gives the same choices on every machine. */
const dice = (seed: string) => {
  let rolls = 0
  const below = (n: number): number => {
    rolls += 1
    return Number(Bun.hash.xxHash32(`${seed}/${rolls}`)) % n
  }
  return {
    below,
    chance: (percent: number): boolean => below(100) < percent,
    list: <T>(length: number, make: (nth: number) => T): T[] =>
      Array.from({ length }, (_, nth) => make(nth)),
    pick: <T>(from: readonly T[]): T => from[below(from.length)] as T
  }
}
type Dice = ReturnType<typeof dice>
/** How many seeds share processes, so the start of each is paid for once. */
export const CREW = 32
export const crewOf = (seed: number): number => Math.floor(seed / CREW)
/** What a crew shares: how each process ends, and what befalls it before. */
const fate = (crew: number) => {
  const { below, list, pick } = dice(`crew ${crew}`)
  return list(2, index => ({
    after: 1 + below(300),
    death: DEATHS[(crew * 2 + index) % DEATHS.length] as string,
    faults: list(2, nth => ({
      bytes: 200 + below(3000),
      ms: pick([-48, -1, 1, 26]) * 3_600_000,
      t: FAULTS[(crew * 4 + index * 2 + nth) % FAULTS.length] as string
    }))
  }))
}
export type Era = ReturnType<typeof fate>[number]
const drawConfig = ({ below, chance, list, pick }: Dice, { death }: Era) => {
  // Ends sooner by its deadline than an idle process or a timeout would.
  const stuck = death !== 'idle' && chance(8)
  const names = ['http', ...list(1 + below(2), () => pick(ADAPTERS))]
  const adapters = names.map((name, nth) => {
    const replies = words(stuck && nth === 0 ? 'hang' : pick(REPLIES))
    const timeout = !stuck && /hang|unread/u.test(`${replies}`) ? 120 : 20_000
    return { minLevel: pick([undefined, ...LEVELS]), name, replies, timeout }
  })
  return {
    adapters,
    aot: chance(60),
    dir: pick(words('ok ok ok ok missing readonly')),
    queue: {
      flushIntervalMs: !stuck && chance(30) ? 4 : 60_000,
      maxBatchSize: pick([1, 2, 5, 20]),
      maxConcurrentRequests: pick([1, 1, 1, 3]),
      maxEntriesPerRequest: pick([1, 3, 500]),
      maxPendingBatches: pick([1, 4, 32]),
      retries: below(3)
    },
    rotate: {
      compress: chance(60),
      maxFiles: pick([undefined, 1, 2, 3, 3, '7d']),
      maxSize: pick([600, 1500, 3000, 1e6])
    },
    sample: chance(20),
    stuck
  }
}
export type Config = ReturnType<typeof drawConfig>
const drawOp = ({ below, chance, list, pick }: Dice, id: number, c: Config) => {
  const out = pick(OUTS)
  const route = pick(words('x x x x fwd twice none skip quiet'))
  return {
    after: !/fwd|twice/u.test(route) && chance(15),
    /** WebSocket: the message hook throws. Else: the logger is looked up. */
    boom: chance(40),
    fork: !/fwd|twice|skip/u.test(route) && chance(20),
    id,
    late: chance(30),
    logs: list(below(3), () => pick(LEVELS)),
    method: out === 'body' ? 'PUT' : pick(words('GET GET GET GET GET HEAD')),
    odd: below(20),
    out: out === 'cut' && route !== 'x' ? 'text' : out,
    pad: chance(40) ? 200 + below(900) : 0,
    route,
    secret: chance(40),
    status: pick([201, 302, 404, 418, 500, 503]),
    wait: chance(30) ? below(8) : 0,
    // Sampling rolls for each line of a WebSocket.
    ws: !c.sample && chance(12)
  }
}
export type Op = ReturnType<typeof drawOp>
export const caseOf = (seed: number) => {
  const eras = fate(crewOf(seed))
  const d = dice(`seed ${seed}`)
  let id = 0
  const lives = eras.map(era => {
    const config = drawConfig(d, era)
    const timed = config.queue.flushIntervalMs < 5
    const acts = words(timed ? 'timer flush' : 'flush flush close')
    // One that waits for another app's vendor is found hung before 30 s.
    const waits = timed ? [0, 40, 3e4] : [0, 40, 3e4, 3e4, 3e4, 3e4]
    const phases = era.faults.map((_, nth) => ({
      act: nth > 0 && d.chance(50) ? 'none' : d.pick(acts),
      ops: d.list(1 + d.below(5), () => {
        id += 1
        return drawOp(d, id, config)
      }),
      timeoutMs: config.stuck ? 60 : d.pick(waits)
    }))
    return { config, phases }
  })
  return { eras, lives, seed }
}
export type Case = ReturnType<typeof caseOf>
export type Life = Case['lives'][number]
