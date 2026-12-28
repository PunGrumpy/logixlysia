import { AsyncLocalStorage } from 'node:async_hooks'
import { Elysia, status as answer } from 'elysia'
import type { AnyElysia } from 'elysia'
import { useLogger as requestLogger } from '../../src/index'
import { contextOf, STREAM_MS } from './model'
import type { Req } from './model'
import { reqOf, runOf, SECRET } from './sinks'
import type { Json, Run } from './sinks'

const PLANTS: ((secret: string) => unknown)[] = [
  s => ({ deep: [{ apiKey: s }], password: s }),
  s => ({ PGPASSWORD: s, accesstoken: s, password2: s }),
  s => ({ 'http.request.header.authorization': s }),
  s => `https://user:${s}@host.example/path`,
  s => `https://host.example/a?token=${s}&b=1`,
  s => `user=a&password=${s}`,
  s => `/a;jsessionid=${s}`,
  s => new Error(`login failed: password=${s}`),
  s => new Error(`{"client_secret":"${s}"}`)
]

const revoked = (): unknown => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}
const circular = (): unknown => {
  const loop: Json = {}
  loop.loop = loop
  return loop
}
const fail = (): never => {
  throw new Error('hostile')
}
const ODD: (() => unknown)[] = [
  revoked,
  circular,
  () => new Date(Number.NaN),
  () => Object.defineProperty({}, 'bad', { enumerable: true, get: fail }),
  () => ({ toJSON: fail }),
  () => new Proxy({ a: 1 }, { get: fail, ownKeys: fail }),
  () => ({ big: 10n, call: fail, symbol: Symbol('s') }),
  () => JSON.parse('{"__proto__":{"polluted":true},"constructor":1}'),
  () => Object.assign(new Error('odd'), { cause: revoked(), stack: 1 })
]

interface Context {
  body?: unknown
  log?: Json
  params: { id: string }
  request: Request
  set: { status?: number }
}

/** The app's routes. Without the plugin there is no `log`, and the same answers. */
export const mount = (app: AnyElysia, inner?: AnyElysia): AnyElysia => {
  const seen = new Map<string, number>()
  const tokenOf = (path: string, end: string): string => {
    const nth = seen.get(path) ?? 0
    seen.set(path, nth + 1)
    return `${path.slice(0, -1)}h${nth}${end}`
  }
  const handler = async ({ body, log: given, params, set }: Context) => {
    const id = Number(/(?<=r)\d+(?=p)/u.exec(params.id)?.[0])
    const run = runOf(params.id) as Run
    const req = reqOf(run, id) as Req
    const { out, status } = req
    const token = tokenOf(params.id, 'z')
    const log = given && req.hook ? (requestLogger() as typeof given) : given
    const write = (): void => {
      if (req.log) {
        const data: Json = { m: { v: token } }
        if (req.secret > 0 || req.odd > 0) {
          data.x = [PLANTS[req.secret - 1]?.(SECRET), ODD[req.odd - 1]?.()]
        }
        if (req.big) {
          data.pad = 'p'.repeat(900)
        }
        const method = req.log === 'WARNING' ? 'warn' : req.log.toLowerCase()
        log?.[method](`msg-${token}`, data)
        if (req.mutate) {
          data.m.v = 'changed after the call'
        }
      }
      if (req.late) {
        log?.mergeContext({ l: token })
      }
      if (log && req.after) {
        const last = (): void => {
          log.mergeContext({ a: token })
          log[run.plan.config.sample ? 'warn' : 'info'](`aft-${token}`)
        }
        run.after.set(token, AsyncLocalStorage.bind(last))
      }
    }
    for (const [name, value] of Object.entries(contextOf(req, token))) {
      log?.mergeContext({ [name]: value })
    }
    if (req.wait > 0) {
      await Bun.sleep(req.wait)
    }
    const chunks = async function* chunks() {
      if (out !== 'sse') {
        write()
      }
      yield 'data: 1\n\n'
      // A client that leaves gets its line though this source never ends. One
      // promise for all of them would keep every app that ever waited on it.
      await (out === 'cut'
        ? Promise.withResolvers<never>().promise
        : Bun.sleep(STREAM_MS))
      if (out === 'genthrow') {
        throw new Error('mid-stream')
      }
      yield 'data: 2\n\n'
    }
    if (out === 'gen' || out === 'genthrow' || out === 'cut') {
      return chunks()
    }
    write()
    if (out === 'throw') {
      throw new AggregateError([new Error('inner')], `boom password=${SECRET}`)
    }
    if (out === 'throwresponse') {
      throw new Response('thrown', { status })
    }
    if (out === 'throwstatus') {
      throw answer(status as 404, 'thrown')
    }
    if (out === 'sse') {
      const headers = { 'content-type': 'text/event-stream' }
      return new Response(chunks() as never, { headers })
    }
    if (out === 'response') {
      return new Response('made', { headers: { 'x-own': '1' }, status })
    }
    if (out === 'set') {
      set.status = status
    }
    return out === 'json' ? { body, id } : 'text'
  }
  // Hands the same Request object on to an app with its own plugin instance.
  const forward = ({ log, params, request }: Context) => {
    log?.mergeContext({ o: tokenOf(params.id, 'f') })
    return inner?.handle(request)
  }
  for (const kind of ['r', 'skip', 'quiet']) {
    app.all(`/${kind}/:id`, handler as never)
  }
  return app.all('/fwd/:id', (inner ? forward : handler) as never)
}

/** One client: what it sends, and everything it can see of the answer. */
export const visit = async (
  server: AnyElysia,
  req: Req,
  path: string,
  again?: Request
) => {
  const leave = new AbortController()
  const request =
    again ??
    new Request(`http://localhost/${req.kind}/${path}?token=${SECRET}`, {
      method: req.method,
      signal: leave.signal,
      ...(req.method === 'PUT' && { body: path })
    })
  const response = await server.handle(request)
  let body = ''
  try {
    if (req.out === 'cut' && req.kind !== 'nope') {
      const chunk = await response.body?.getReader().read()
      body = String(chunk?.value)
      leave.abort()
    } else {
      body = await response.text()
    }
  } catch (error) {
    body = `broken: ${error}`
  }
  const { 'x-request-id': ids = '', ...headers } = Object.fromEntries(
    response.headers
  )
  const seen = { body, headers, status: response.status }
  // The app that answered puts its own id behind the forwarding one's.
  return { request, requestId: ids.split(', ').at(-1) as string, seen }
}

const twin = (aot: boolean): AnyElysia =>
  mount(new Elysia({ aot }), mount(new Elysia({ aot })))
export const twins = { ahead: twin(true), dynamic: twin(false) }
