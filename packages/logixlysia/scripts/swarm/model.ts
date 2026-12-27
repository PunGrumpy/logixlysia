// A run is plain data: a config and a list of operations, both drawn from the
// seed. `predict` is a perfect logger: it says which lines one request writes.
const LEVELS = ['DEBUG', 'INFO', 'WARNING', 'ERROR'] as const
const PLAIN = [
  'text',
  'json',
  'set',
  'response',
  'throw',
  'throwresponse',
  'throwstatus'
] as const
const STREAMS = ['gen', 'genthrow', 'sse', 'cut'] as const
/** Their answers can say that a part of the batch was not stored. */
const REJECTING = new Set(['axiom', 'http', 'otlp'])
/** How long a streamed body takes after its first chunk. */
export const STREAM_MS = 4

export type Level = (typeof LEVELS)[number]
export type Config = ReturnType<typeof drawConfig>
export type Req = ReturnType<typeof drawRequest>
export type Op =
  | Req
  | { t: 'close' | 'flush'; deadline?: number }
  | { t: 'idle' | 'settle' }
  | { t: 'masked'; time: 'invalid' | 'none' | 'ok' | 'text' }
  | { t: 'ws'; id: number; throws: boolean }
  | { t: 'reuse'; of: number }
export interface Plan {
  config: Config
  ops: Op[]
}
type Reply = 'bad' | 'big' | 'err' | 'hang' | 'hold' | 'ok' | 'part' | 'retry'

export const rank = (level?: string): number => LEVELS.indexOf(level as Level)

export const dice = (seed: number) => {
  let state = seed + 1
  const next = (): number => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
  // Seeds that follow each other start out alike.
  Array.from({ length: 4 }, next)
  const int = (low: number, high: number): number =>
    low + Math.floor(next() * (high - low + 1))
  return {
    chance: (p: number): boolean => next() < p,
    int,
    pick: <T>(...items: readonly T[]): T => items[int(0, items.length - 1)] as T
  }
}
type Dice = ReturnType<typeof dice>

const drawConfig = ({ chance, int, pick }: Dice, adapters: string[]) => {
  const adapter = chance(0.5) ? 'http' : pick(...adapters)
  const mood = int(0, 9)
  // A rejection read past the timeout is an unread answer, so not with `hang`.
  const part = mood < 9 && REJECTING.has(adapter) ? 'part' : 'ok'
  const rough = Array.from({ length: 5 }, () =>
    pick<Reply>('ok', 'ok', 'retry', 'big', 'bad', 'err', part)
  )
  const calm: Reply[] = mood < 4 ? ['ok'] : ['big', part, part, 'retry']
  const rotate = chance(0.4)
    ? { compress: chance(0.5), maxFiles: pick(1, 2, 50), old: pick(0, 1900) }
    : undefined
  const stuck = mood === 9 ? [pick<Reply>('hang', 'hold', 'hold')] : []
  return {
    adapter,
    aot: chance(0.8),
    autoRedact: chance(0.6),
    batch: int(1, 8),
    concurrent: pick(1, 1, 2, 3),
    /** The disk of the log file has no space left. */
    diskFull: rotate === undefined && chance(0.1),
    late: chance(0.4),
    minLevel: chance(0.3) ? ('WARNING' as const) : undefined,
    noDebug: chance(0.2),
    pending: int(1, 4),
    perRequest: pick(2, 5, 500),
    query: chance(0.5),
    quiet: chance(0.5),
    replies: mood < 6 ? calm : [...stuck, ...rough],
    // A `hold` only holds after a send that has no retry left.
    retries: mood === 9 ? 0 : int(0, 2),
    rotate,
    sample: chance(0.2),
    skip: chance(0.5),
    timer: chance(mood === 9 ? 0.7 : 0.3),
    waitUntil: chance(0.2)
  }
}

const drawRequest = ({ chance, int, pick }: Dice, id: number, by: Config) => ({
  /** Merges and logs again when the response is gone. */
  after: chance(0.3),
  big: by.rotate !== undefined && chance(0.5),
  /** Logs through `useLogger()`. */
  hook: by.aot && chance(0.3),
  id,
  kind: pick('r', 'r', 'r', 'skip', 'quiet', 'nope', 'fwd'),
  /** Merges once more after the log line. */
  late: chance(0.4),
  log: chance(0.7) ? pick(...LEVELS) : undefined,
  method: pick('GET', 'GET', 'PUT'),
  /** Changes the logged object right after the call. */
  mutate: chance(0.5),
  /** Which hostile value is logged beside the secret. */
  odd: chance(0.3) ? int(1, 9) : 0,
  // Without `aot` the plugin writes the line before a body ends.
  out: pick(...PLAIN, ...(by.aot ? STREAMS : [])),
  secret: chance(0.5) ? int(1, 9) : 0,
  status: pick(200, 201, 302, 404, 422, 503),
  t: 'req' as const,
  /** Milliseconds between the handler's merges and its log line. */
  wait: chance(0.6) ? 0 : int(1, 3)
})

export const generate = (seed: number, adapters: string[]): Plan => {
  const rolls = dice(seed)
  const { chance, int, pick } = rolls
  const config = drawConfig(rolls, adapters)
  const ops: Op[] = []
  const reusable: number[] = []
  const length = int(2, 18)
  while (ops.length < length) {
    const roll = int(0, 19)
    if (roll === 0) {
      ops.push({ deadline: pick(undefined, 0, 5, 15), t: 'flush' })
    } else if (roll < 3) {
      ops.push({ t: pick('idle', 'settle') }, { t: 'flush' })
    } else if (roll === 3 && chance(0.5)) {
      ops.push({ t: 'settle' }, { t: 'close' })
    } else if (roll === 3) {
      ops.push({ t: 'masked', time: pick('invalid', 'none', 'ok', 'text') })
    } else if (roll === 4 && chance(0.3)) {
      ops.push({ id: ops.length, t: 'ws', throws: chance(0.3) })
    } else if (roll < 7 && reusable.length > 0) {
      ops.push({ of: pick(...reusable), t: 'reuse' })
    } else {
      const request = drawRequest(rolls, ops.length, config)
      ops.push(request)
      if (request.method === 'GET' && request.out !== 'cut') {
        reusable.push(request.id)
      }
    }
  }
  const deadline = pick(undefined, undefined, 10)
  return { config, ops: [...ops, { t: 'settle' }, { deadline, t: 'close' }] }
}

/** One line a perfect logger writes, by the key a sink's copy is found by. */
export interface Line {
  context: Record<string, unknown>
  key: string
  level: Level
  status?: number
}

const levelOf = (status: number): Level => {
  if (status >= 500) {
    return 'ERROR'
  }
  return status >= 400 ? 'WARNING' : 'INFO'
}

/** What the handler of `req` merges before it logs. */
export const contextOf = (req: Req, token: string): Line['context'] =>
  Object.fromEntries(
    Array.from({ length: (req.id % 3) + 1 }, (_, i) => [`c${i}`, token])
  )

/** `status` and `requestId` are what the client got; the model never guesses. */
export const predict = (
  config: Config,
  req: Req,
  seen: { path: string; requestId: string; status: number; token: string }
): Line[] => {
  const { requestId, status, token } = seen
  if (config.skip && req.kind === 'skip') {
    return []
  }
  const handled = req.kind !== 'nope'
  const threw = handled && ['genthrow', 'throw'].includes(req.out)
  const before = { ...(handled && contextOf(req, token)), requestId }
  const context = { ...before, ...(handled && req.late && { l: token }) }
  const level = threw ? 'ERROR' : levelOf(status)
  // Head sampling drops DEBUG and INFO, and the tail brings a 500 back whole.
  const thin = (line: Line, rescued: boolean): Line[] =>
    config.sample && !rescued && rank(line.level) < 2 ? [] : [line]
  const rescued = threw || status >= 500
  const outer = token.replace('z', 'f')
  return [
    ...(handled && req.log
      ? thin(
          {
            context: { ...before, m: { v: token } },
            key: `msg-${token}`,
            level: req.log
          },
          rescued
        )
      : []),
    ...(config.quiet && req.kind === 'quiet' && level === 'INFO'
      ? []
      : thin(
          { context, key: handled ? token : seen.path, level, status },
          rescued
        )),
    ...(req.kind === 'fwd'
      ? thin(
          { context: { o: outer }, key: outer, level: levelOf(status), status },
          status >= 500
        )
      : []),
    ...(handled && req.after
      ? [
          {
            context: { ...context, a: token },
            key: `aft-${token}`,
            // Head sampling would have a say in an INFO line.
            level: config.sample ? ('WARNING' as const) : ('INFO' as const)
          }
        ]
      : [])
  ].filter(line => !(config.noDebug && line.level === 'DEBUG'))
}
