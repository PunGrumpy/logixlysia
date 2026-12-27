import { AsyncLocalStorage } from 'node:async_hooks'
import { status as answer } from 'elysia'
import type { AnyElysia } from 'elysia'
import { useLogger as current } from '../../src/index'
import { SECRET as S } from './plan'
import type { Json, Op } from './plan'

const fail = (error: unknown = new Error('hostile')): never => {
  throw error
}
const PLANTS = [
  { PGPASSWORD: S, deep: [{ apiKey: S, 'x-api-key': [S] }], password2: S },
  { accesstoken: S, 'http.request.header.authorization': S, password: S },
  `https://user:${S}@host.example/path`,
  `see postgres://user:p@${S}@host.example/db now`,
  `https://host.example/a?token=${S}&b=1`,
  `/cb#access_token=${S}`,
  `user=a&password=${S}`,
  `/a;jsessionid=${S}`,
  new Error(`login failed: password=${S}`),
  new Error(`{"client_secret":"${S}"}`),
  `authorization: Bearer ${S}${S}${S}`,
  new Map([['password', S]])
]
const ODD: unknown[] = [
  new Date(Number.NaN),
  Object.defineProperty({}, 'bad', { enumerable: true, get: fail }),
  { big: 10n, call: fail, toJSON: fail },
  JSON.parse('{"__proto__":{"polluted":true},"constructor":1}')
]
const BREAKS = 'a\nb\rc\u0085d\u2028e\u2029f\u001B[2K'
const chunks = async function* chunks(out: string) {
  yield 'data: 1\n\n'
  await (out === 'cut' ? Promise.withResolvers().promise : Bun.sleep(1))
  if (/genthrow|gennull/u.test(out)) {
    fail(out === 'gennull' ? null : undefined)
  }
  yield 'data: 2\n\n'
}
const headers = { 'x-own': '1' }
const ANSWERS: Record<string, (op: Op, context: Json) => unknown> = {
  assign: ({ status }, { set }) => {
    set.headers = headers
    set.status = status
    return 'assigned'
  },
  redirect: () => Response.redirect('/elsewhere', 302),
  response: ({ status }) => new Response('made', { headers, status }),
  sse: ({ out }) =>
    new Response(chunks(out) as never, {
      headers: { 'content-type': 'text/event-stream' }
    }),
  throw: () => fail(new AggregateError([fail], `password=${S}`)),
  throwresponse: ({ status }) => fail(new Response('thrown', { status })),
  throwstatus: ({ status }) => fail(answer(status as 404, 'thrown'))
}
const handler = async (context: Json): Promise<unknown> => {
  const { body, log: given, params, request } = context
  const token = params.id
  const op = JSON.parse(request.headers.get('x-op') ?? '{}') as Op
  const log = given && op.boom ? (current() as Json) : given
  log?.mergeContext(op.secret ? { a: token, x: PLANTS } : { a: token })
  await Bun.sleep(op.wait)
  for (const [nth, level] of op.logs.entries()) {
    const m = { v: token }
    const data = { m, pad: 'p'.repeat(op.pad), x: ODD[op.odd - 1] }
    const method = level === 'WARNING' ? 'warn' : level.toLowerCase()
    log?.[method](`note ~${nth}~ ${BREAKS}`, data)
    m.v = 'changed after the call'
  }
  if (op.late) {
    log?.mergeContext({ l: token })
  }
  if (op.fork) {
    log?.fork(`job-${token}`, async (inner: Json) => {
      await Bun.sleep(1)
      inner.warn('note ~f~')
    })
  }
  if (op.after) {
    const last = (): void => {
      log?.mergeContext({ z: token })
      log?.warn('note ~z~')
    }
    setTimeout(AsyncLocalStorage.bind(last), 3)
  }
  if (/^gen|cut/u.test(op.out)) {
    return chunks(op.out)
  }
  return ANSWERS[op.out]?.(op, context) ?? { body, out: op.out }
}
/** The one route. `inner` gets the same Request object, as a mounted app. */
export const mount = (app: AnyElysia, inner?: AnyElysia): AnyElysia => {
  const route = async ({ body, log, params, request, set }: Json) => {
    if (!(inner && /fwd|twice/u.test(params.kind))) {
      return await handler({ body, log, params, request, set })
    }
    log?.mergeContext({ o: '~o~' })
    if (params.kind === 'twice') {
      await inner.handle(request).then(first => first.text())
    }
    return await inner.handle(request)
  }
  return app.all('/:kind/:id', route as never)
}
