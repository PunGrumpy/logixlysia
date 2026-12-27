import type { LogLevel } from '../../src/interfaces'
import type { Config, Json, Op } from './plan'

export const rank = (level?: string): number =>
  ['DEBUG', 'INFO', 'WARNING', 'ERROR'].indexOf(level ?? 'DEBUG')
const levelOf = (status: number): LogLevel => {
  const loud = status >= 500 ? 'ERROR' : 'WARNING'
  return status >= 400 ? loud : 'INFO'
}
/** The lines every sink that takes their level holds, each `count` times. */
export const wants = (op: Op, token: string, config: Config, seen: Json) => {
  const { method, out, route } = op
  const { id, status } = seen
  const line = (tag: string, level: LogLevel, rest: Json): Json => {
    const key = `${token}${tag}`
    return { context: {}, count: 1, key, later: false, level, method, ...rest }
  }
  if (op.ws) {
    const hook = { later: true, method: 'WS', status: 200 }
    return [
      line('', 'INFO', { later: true, method: 'GET', status: 101 }),
      line('opened', 'INFO', hook),
      op.boom
        ? line('message', 'ERROR', { ...hook, status: undefined })
        : line('message', 'INFO', hook),
      line('closed', 'INFO', hook)
    ]
  }
  if (route === 'none' || route === 'skip') {
    const count = route === 'none' ? 1 : 0
    return [line('', 'WARNING', { context: { requestId: id }, count, status })]
  }
  const count = route === 'twice' ? 2 : 1
  // Its client sees only the id of the second pass.
  const base = count > 1 ? { a: token } : { a: token, requestId: id }
  const context = op.late ? { ...base, l: token } : base
  // Nobody reads the body of a HEAD, so nothing in it can fail. Without `aot`
  // the line is written before the body runs.
  const broke = /genthrow|gennull/u.test(out) && method !== 'HEAD' && config.aot
  const level = broke ? 'ERROR' : levelOf(status)
  const shown = route === 'quiet' && level === 'INFO' ? 0 : count
  const later = out === 'cut'
  const last = { context: { ...context, z: token }, later: true }
  const inner = { context: { ...base, m: { v: token } }, count }
  const own = [
    ...op.logs.map((of, nth) => line(`${nth}`, of, inner)),
    line('', level, { context, count: shown, later, status }),
    line('z', 'WARNING', { ...last, count: Number(op.after) })
  ]
  const outer = Number(/fwd|twice/u.test(route))
  const job = {
    context: { parentRequestId: id },
    count: Number(op.fork),
    later: true,
    method: 'JOB'
  }
  const others = [
    line('o', levelOf(status), { context: { o: '~o~' }, count: outer, status }),
    line('f', 'WARNING', job),
    line('J', 'INFO', { ...job, status: 200 })
  ]
  // Sampling keeps warnings, and a request whole when it ends in a 5xx.
  const sample = (want: Json): Json =>
    config.sample && rank(want.level) < 2 ? { ...want, count: 0 } : want
  return [...(level === 'ERROR' ? own : own.map(sample)), ...others.map(sample)]
}
