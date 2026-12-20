import type { Elysia } from 'elysia'
import { status as statusResult } from 'elysia'
import { useLogger } from '../../src/index'
import type {
  Logger,
  LogLevel,
  RequestScopedLogger
} from '../../src/interfaces'
import { expectLine, hides, hidesAccessLine, LEVELS, times } from './app'
import type { AppModel, Fail, Handler, Scope } from './app'
import {
  hostileThrown,
  payload,
  secrets,
  secretText,
  thrown,
  token
} from './payload'
import { forever, idle, ignore, now, Rng, sleep } from './sim'

type Log = RequestScopedLogger

interface Thrown {
  /** A `status()` result or a Response: an answer, not an error. */
  answer?: boolean
  at: number
  tokens: string[]
}

interface Visit extends Scope {
  area: string
  client: { after: number; kind: 'abort' | 'cancel' | 'read' }
  discarded: boolean
  forwardTo?: AppModel
  /** Forwards a new Request, not the one it got. */
  forwardsCopy: boolean
  kind: string
  q: string
  seed: number
  threw?: Thrown
}

export interface World {
  apps: AppModel[]
  /** The plugin wraps the handler; otherwise it sees a request only in hooks. */
  compiled: boolean
  control: Elysia
  fail: Fail
  grouped: boolean
  /** Strings that belong in no record whatever the settings. */
  never: Set<string>
  rng: Rng
}

/** Renamed, since oxlint reads any `use` name as a React hook. */
const currentLogger = useLogger

const silent: Log = {
  debug: ignore,
  discard: ignore,
  error: ignore,
  fork: () => Promise.resolve(),
  info: ignore,
  mergeContext: ignore,
  warn: ignore
}

const write = (
  log: Log,
  level: LogLevel,
  message: string,
  context?: Record<string, unknown>
): void => {
  const method = {
    DEBUG: 'debug',
    ERROR: 'error',
    INFO: 'info',
    WARNING: 'warn'
  } as const
  log[method[level]](message, context)
}

interface Run {
  /** Absent in the control app, where nothing is logged. */
  app?: AppModel
  /** Tokens every line of this scope has besides its context. */
  base: string[]
  log: Log
  rng: Rng
  scope: Scope
  world: World
}

/** These keep or read a record in a way that hostile values in it do not survive. */
const isPlain = (app?: AppModel): boolean =>
  app !== undefined && (app.readsLate || app.config.sampling !== undefined)

const say = (
  run: Run,
  emit?: (message: string, context: Record<string, unknown>) => void
): void => {
  const { app, base, log, rng, scope } = run
  const { mutate, tokens, value } = payload(rng, isPlain(run.app))
  const level = emit ? 'INFO' : rng.pick(LEVELS)
  const id = token('m')
  const noise = rng.pick([
    '',
    '',
    '\u001B[31mred',
    'two\nlines',
    '\u2028\u202E',
    secretText(rng)
  ])
  if (app) {
    expectLine(app, scope, level, [...base, id, ...tokens])
  }
  if (emit) {
    emit(`${id} ${noise}`, value)
  } else {
    write(log, level, `${id} ${noise}`, value)
  }
  if (app?.readsLate === false) {
    mutate?.()
  }
}

const merge = (run: Run): void => {
  const { log, rng, scope } = run
  const key = token('m').replace('_', '')
  if (rng.chance(0.3)) {
    const ok = token('c')
    scope.context.add(ok)
    log.mergeContext({ shared: { [key]: ok } })
    return
  }
  const { tokens, value } = payload(rng, isPlain(run.app))
  for (const one of tokens) {
    scope.context.add(one)
  }
  log.mergeContext({ [key]: value })
}

const newScope = (label: string): Scope => ({
  buffered: 0,
  context: new Set(),
  hidden: false,
  label,
  rescued: false,
  start: now()
})

/** Runs the body of a job or a fork, and expects its closing line. */
const jobBody =
  (
    run: Run,
    failure: { tokens: string[]; value: unknown } | undefined,
    burst = 0
  ) =>
  async (log: Log): Promise<string> => {
    const { app, base, rng, scope } = run
    const inner = { ...run, log }
    await times(burst, () => say(inner))
    await times(burst > 0 ? 0 : rng.int(0, 2), async () => {
      say(inner)
      merge(inner)
      await sleep(rng.int(1, 40))
    })
    scope.rescued = failure !== undefined
    if (app) {
      expectLine(
        app,
        scope,
        failure ? 'ERROR' : 'INFO',
        [...base, ...(failure?.tokens ?? [])],
        { final: true, status: failure ? 500 : 200 }
      )
    }
    if (failure) {
      throw failure.value
    }
    return 'done'
  }

const fork = (run: Run): void => {
  const { app, log, scope } = run
  const label = token('m')
  if (!app) {
    return
  }
  const { rng } = run
  const job = newScope('fork')
  const parent = app.config.requestId ? [scope.rid ?? ''] : run.base
  app.minting = job
  log.fork(
    `job-${label}`,
    jobBody(
      { ...run, base: [label, ...parent], scope: job },
      rng.chance(0.3) ? thrown(rng) : undefined
    )
  )
  app.minting = undefined
}

export const runJob = async (
  world: World,
  app: AppModel,
  burst?: number
): Promise<void> => {
  const { fail, rng } = world
  const label = token('m')
  const scope = newScope('job')
  const failure = rng.chance(0.3) ? thrown(rng) : undefined
  const run: Run = { app, base: [label], log: silent, rng, scope, world }
  app.minting = scope
  const work = app.plugin.runJob(`job-${label}`, jobBody(run, failure, burst))
  app.minting = undefined
  let threw: unknown
  try {
    await work
  } catch (error) {
    threw = error
  }
  if (threw !== failure?.value) {
    fail('response', `runJob() did not rethrow what its job threw`)
  }
}

interface Step {
  context: Parameters<Handler>[0]
  run: Run
  visit: Visit
}

/** Its own random stream, for work the control app does not do at the same moment. */
const aside = (run: Run): Run => ({ ...run, rng: new Rng(run.rng.int(1, 1e9)) })

const step = async ({ context, run, visit }: Step): Promise<void> => {
  const { app, base, log, rng } = run
  switch (rng.int(0, 11)) {
    case 0: {
      const { tokens, value } = thrown(rng)
      const id = token('m')
      if (app) {
        expectLine(app, visit, 'ERROR', [...base, ...tokens, id])
      }
      log.error(value, { id })
      return
    }
    case 1: {
      visit.discarded = true
      log.discard()
      return
    }
    case 2: {
      fork(aside(run))
      return
    }
    case 3: {
      const { logger } = context.store as { logger?: Logger }
      say(run, (message, fields) =>
        logger?.info(context.request, message, fields)
      )
      return
    }
    case 4: {
      const late = aside(run)
      setTimeout(() => say(late), rng.int(1, 300))
      return
    }
    case 5: {
      await times(rng.int(5, 30), () => say(run))
      return
    }
    case 6:
    case 7: {
      merge(run)
      return
    }
    case 8:
    case 9: {
      await sleep(rng.int(1, 120))
      return
    }
    default: {
      say(run)
    }
  }
}

const raise = (
  visit: Visit,
  value: unknown,
  tokens: string[],
  answer = false
): never => {
  visit.threw = { answer, at: now(), tokens }
  throw value
}

/** The longest a stream sleeps between two chunks. */
export const STREAM_STEP_MS = 30

/** Inside a body, where only the plugin's wrapper keeps the logger in scope. */
const sayInBody = (run: Run, visit: Visit): void => {
  const scoped = run.app?.config.useAsyncLocalStorage && visit.kind !== 'events'
  say(scoped ? { ...run, log: currentLogger() } : run)
}

const stream = async function* stream(
  run: Run,
  visit: Visit
): AsyncGenerator<string> {
  const { rng } = run
  yield 'a'
  await sleep(rng.int(1, STREAM_STEP_MS))
  sayInBody(run, visit)
  yield 'b'
  merge(run)
  await sleep(rng.int(1, STREAM_STEP_MS))
  if (visit.kind === 'streamFails') {
    const { tokens, value } = thrown(rng)
    raise(visit, value, tokens)
  }
  if (visit.kind === 'streamHangs') {
    await forever()
  }
  yield 'c'
}

const syncStream = function* syncStream(
  run: Run,
  visit: Visit
): Generator<string> {
  yield 'a'
  sayInBody(run, visit)
  yield 'b'
}

const eventStream = (run: Run, visit: Visit): Response => {
  const source = stream(run, visit)
  const body = new ReadableStream<Uint8Array>({
    cancel: async () => {
      await source.return(undefined)
    },
    pull: async controller => {
      const { done, value } = await source.next()
      if (done) {
        controller.close()
        return
      }
      controller.enqueue(new TextEncoder().encode(`data: ${value}\n\n`))
    }
  })
  return new Response(body, {
    headers: { 'content-type': 'text/event-stream' }
  })
}

const finish = ({ context, run, visit }: Step): unknown => {
  const { rng } = run
  switch (visit.kind) {
    case 'json': {
      return { ok: true }
    }
    case 'set': {
      context.set.status = rng.pick([201, 404, 503])
      return 'set'
    }
    case 'status': {
      return statusResult(rng.pick([202, 409, 500]), 'body')
    }
    case 'response': {
      return new Response('made', { status: rng.pick([200, 203, 410, 502]) })
    }
    case 'throw': {
      const { tokens, value } = thrown(rng)
      return raise(visit, value, tokens)
    }
    case 'throwStatus': {
      const ok = token('c')
      const code = rng.pick([403, 500])
      return raise(visit, statusResult(code, `said ${ok}`), [ok], true)
    }
    case 'throwResponse': {
      return raise(
        visit,
        new Response('no', { status: rng.pick([302, 401, 500]) }),
        [],
        true
      )
    }
    case 'hostile': {
      return raise(visit, hostileThrown(rng), [])
    }
    case 'stream':
    case 'streamFails':
    case 'streamHangs': {
      return stream(run, visit)
    }
    case 'syncStream': {
      return syncStream(run, visit)
    }
    case 'events': {
      return eventStream(run, visit)
    }
    default: {
      return 'ok'
    }
  }
}

/** The program of one request. The seed is the visit's, so the control app runs the same one. */
const program =
  (world: World, app: AppModel | undefined, visit: Visit): Handler =>
  context => {
    const { log = silent } = context as { log?: Log }
    const run: Run = {
      app,
      base: [visit.q],
      log,
      rng: new Rng(visit.seed),
      scope: visit,
      world
    }
    const at: Step = { context, run, visit }
    if (run.rng.chance(0.3)) {
      return finish(at)
    }
    const work = async (): Promise<unknown> => {
      await times(run.rng.int(0, 5), () => step(at))
      const own = aside(run)
      let leaks = false
      if (app && visit.forwardTo) {
        const { request } = context
        const next = visit.forwardsCopy
          ? new Request(request.url.replace(/t\/\w+/u, 't/sync'))
          : request
        const area = visit.forwardsCopy ? 'sync' : visit.area
        await visitAgain(world, visit.forwardTo, { ...visit, area }, next)
        // Where the plugin has only its hooks, a nested request that awaits, or
        // that is the caller's own, leaves its logger behind, a known limit.
        leaks =
          !world.compiled && (next === request || app.root.config.aot === false)
      }
      if (app?.config.useAsyncLocalStorage && !leaks) {
        say({ ...own, log: currentLogger() })
      }
      return finish(at)
    }
    return work()
  }

export const handlerFor =
  (world: World) =>
  (app: AppModel): Handler =>
  // Named one by one: Elysia reads the source to learn what a handler uses.
  ({ log, request, set, store }) =>
    program(
      world,
      app,
      app.scopes.get(request) as Visit
    )({ log, request, set, store })

const controlVisits = new WeakMap<Request, Visit>()
export const controlHandler =
  (world: () => World): Handler =>
  ({ request, set, store }) =>
    program(
      world(),
      undefined,
      controlVisits.get(request) as Visit
    )({ request, set, store })

const readChunks = async (
  reader: ReadableStreamDefaultReader<Uint8Array | string>,
  visit: Visit,
  abort: () => void,
  text = '',
  count = 0
): Promise<string> => {
  const { after, kind } = visit.client
  if (kind !== 'read' && count >= after) {
    if (kind === 'abort') {
      abort()
    } else {
      await reader.cancel()
    }
    return `${text}<left>`
  }
  const { done, value } = await reader.read()
  if (done) {
    return text
  }
  // Elysia hands over a string chunk as it is.
  const chunk =
    typeof value === 'string' ? value : new TextDecoder().decode(value)
  return readChunks(reader, visit, abort, text + chunk, count + 1)
}

interface Reply {
  body: string
  headers?: Headers
  status: number
}

/** A client: sends, reads as far as it means to, and notes what it got. */
const exchange = async (
  root: Elysia,
  request: Request,
  visit: Visit,
  abort: () => void
): Promise<Reply> => {
  let response: Response
  try {
    response = await root.handle(request)
  } catch {
    return { body: '<rejected>', status: 500 }
  }
  const { headers, status } = response
  try {
    const reader = response.body?.getReader()
    const body = reader ? await readChunks(reader, visit, abort) : ''
    return { body, headers, status }
  } catch {
    return { body: '<broken>', headers, status }
  }
}

const levelOf = (status: number, failed: boolean): LogLevel => {
  if (status >= 500 || (failed && status < 400)) {
    return 'ERROR'
  }
  return status >= 400 ? 'WARNING' : 'INFO'
}

/** Expects the one closing line of a request whose response has ended. */
const expectFinal = (app: AppModel, visit: Visit, status: number): void => {
  const failed = visit.threw !== undefined && visit.threw.answer !== true
  visit.rescued = status >= 400 || failed || visit.area === 'keep'
  const hidden =
    status < 400 &&
    !failed &&
    (visit.discarded || hidesAccessLine(app, visit.area))
  if (hidden) {
    return
  }
  const message = failed || status >= 400 ? (visit.threw?.tokens ?? []) : []
  expectLine(app, visit, levelOf(status, failed), [visit.q, ...message], {
    about: visit.client.kind === 'cancel',
    final: true,
    status
  })
}

const shown = (body: string): string =>
  body.replaceAll(/[cmq]\d+_|zs\d+x|[34]\d{3}-01-01/gu, '#')

const send = async (
  world: World,
  app: AppModel,
  visit: Visit,
  request: Request,
  abort: () => void
): Promise<Reply> => {
  app.scopes.set(request, visit)
  visit.hidden = hides(app, visit.area)
  visit.start = now()
  app.minting = visit
  const { requestId } = app.config
  const header = typeof requestId === 'object' ? (requestId.header ?? '') : ''
  const inbound = header ? (request.headers.get(header) ?? '') : ''
  if (inbound.startsWith('c')) {
    visit.context.add(inbound)
    visit.rid = inbound
  }
  const sent = exchange(app.root, request, visit, abort)
  app.minting = undefined
  const reply = await sent
  // Without the wrap, the line is written by hooks that run after the response.
  await idle()
  if (visit.client.kind === 'cancel') {
    // The source runs on to its next `yield`, and only then is it closed.
    await sleep(STREAM_STEP_MS)
    await idle()
  }
  expectFinal(app, visit, reply.status)
  if (header && reply.headers) {
    const id = reply.headers.get(header) ?? ''
    if (!visit.context.has(id)) {
      world.fail(
        'response',
        `the response carries request id '${id}', not its own`
      )
    }
  }
  return reply
}

const copyOf = (visit: Visit): Visit => ({
  ...visit,
  ...newScope(visit.label),
  discarded: false,
  forwardTo: undefined,
  threw: undefined
})

/** The same Request object again: in another app, or later in the same one. */
const visitAgain = async (
  world: World,
  app: AppModel,
  visit: Visit,
  request: Request
): Promise<void> => {
  const again = {
    ...copyOf(visit),
    kind: 'text',
    label: `again ${visit.label}`
  }
  // The clock of a forwarded Request is its first dispatch's, a known limit.
  await send(world, app, again, request, ignore)
  again.start = Number.NaN
}

const KINDS = [
  'text',
  'text',
  'json',
  'set',
  'status',
  'response',
  'throw',
  'throw',
  'throwStatus',
  'throwResponse'
]
/** Elysia fails on both without a compiled handler, before any hook runs. */
const COMPILED = [
  'hostile',
  'stream',
  'streamFails',
  'streamHangs',
  'syncStream',
  'events'
]

const makeRequest = (
  world: World,
  app: AppModel,
  visit: Visit
): ((signal: AbortSignal) => Request) => {
  const { never, rng } = world
  const { config } = app
  const marks = [token('c'), token('c'), token('c')].map(id =>
    id.replace('c', 'zs').replace('_', 'x')
  )
  const [inQuery = '', inHeader = '', inBody = ''] = marks
  for (const mark of marks) {
    secrets.add(mark)
  }
  never.add(inHeader)
  // A forwarded Request is logged with the other app's settings.
  if (!world.apps.some(other => other.config.logQueryParams)) {
    never.add(inQuery)
  }
  const headers: Record<string, string> = {
    authorization: `Bearer ${inHeader}`,
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0',
    'x-forwarded-for': '198.51.100.7'
  }
  if (typeof config.requestId === 'object' && rng.chance(0.4)) {
    headers[config.requestId.header ?? ''] = rng.chance(0.5)
      ? token('c')
      : 'not an id!'
  }
  const path = `${visit.area}/${visit.q}`
  const url = `http://localhost/${path.replace('bad/', 'r/')}?token=${inQuery}&n=1`
  const bodies: Record<string, string | undefined> = {
    bad: `{"password": "${inBody}", `,
    v: JSON.stringify({ age: rng.chance(0.5) ? 3 : 'x', password: inBody })
  }
  const body = bodies[visit.area]
  if (!world.apps.some(other => other.config.logErrorPayload)) {
    never.add(inBody)
  }
  if (body) {
    headers['content-type'] = 'application/json'
  }
  return signal =>
    new Request(url, { body, headers, method: body ? 'POST' : 'GET', signal })
}

/** One client, start to end, checked against an app without the plugin. */
export const visitApp = async (world: World, app: AppModel): Promise<void> => {
  const { apps, compiled, control, fail, rng } = world
  const kind = rng.pick(compiled ? [...KINDS, ...COMPILED, ...COMPILED] : KINDS)
  // A group never hears of a path it does not have.
  const miss = world.grouped ? 'r' : 'none'
  const isStream = kind !== 'hostile' && COMPILED.includes(kind)
  const leaves =
    kind === 'streamHangs'
      ? 'abort'
      : rng.pick(['read', 'cancel', 'abort'] as const)
  const area = isStream
    ? 'r'
    : rng.pick(['r', 'r', 'r', 'keep', 'quiet', 'skip', miss, 'v', 'bad'])
  const client: Visit['client'] = {
    after: kind === 'streamHangs' ? 2 : rng.int(1, 2),
    kind:
      isStream && kind !== 'streamFails' && kind !== 'syncStream'
        ? leaves
        : 'read'
  }
  const visit: Visit = {
    ...newScope(`${kind} ${area} ${client.kind}`),
    area,
    client,
    discarded: false,
    forwardsCopy: rng.chance(0.5),
    forwardTo: rng.chance(0.2) ? apps.find(other => other !== app) : undefined,
    kind,
    q: token('q'),
    seed: rng.int(1, 1e9)
  }
  const build = makeRequest(world, app, visit)
  const [leaving, plainLeaving] = [new AbortController(), new AbortController()]
  const [ours, theirs] = [build(leaving.signal), build(plainLeaving.signal)]
  const plain = copyOf(visit)
  controlVisits.set(theirs, plain)
  const [reply, wanted] = await Promise.all([
    send(world, app, visit, ours, () => leaving.abort()),
    exchange(control, theirs, plain, () => plainLeaving.abort())
  ])
  if (
    reply.status !== wanted.status ||
    shown(reply.body) !== shown(wanted.body)
  ) {
    fail(
      'response',
      `${kind} got ${reply.status} '${reply.body}', and ${wanted.status} '${wanted.body}' without the logger`
    )
  }
  if (!isStream && ours.method === 'GET' && rng.chance(0.2)) {
    await sleep(rng.int(1, 400))
    await visitAgain(world, rng.pick(apps), visit, ours)
  }
}

/** A socket's hooks, called as Elysia calls them: a new wrapper for each event. */
export const openSocket = async (
  world: World,
  app: AppModel
): Promise<void> => {
  const { fail, rng } = world
  const { plugin } = app
  const scope = newScope('socket')
  const path = token('q')
  const { logger } = plugin.store as unknown as { logger: Logger }
  const raw = {}
  const wrapper = () => ({
    data: { request: new Request('http://localhost/up') },
    id: 'ws1',
    raw
  })
  const hook =
    (failure?: { tokens: string[]; value: unknown }) =>
    (ws: object): unknown => {
      const id = token('c')
      scope.context.add(id)
      logger.mergeContext(ws, { [id]: id })
      expectLine(
        app,
        scope,
        failure ? 'ERROR' : 'INFO',
        [path, ...(failure?.tokens ?? [])],
        {
          unsampled: true,
          status: failure ? undefined : 200
        }
      )
      if (failure) {
        throw failure.value
      }
      return id
    }
  const call = async (name: 'close' | 'message' | 'open'): Promise<void> => {
    const failure = rng.chance(0.25) ? thrown(rng) : undefined
    const hooks = plugin.wrapWs(`/ws/${path}`, {
      [name]: rng.chance(0.5)
        ? hook(failure)
        : (ws: object) => Promise.resolve().then(() => hook(failure)(ws))
    }) as Record<string, (...args: unknown[]) => unknown>
    let threw: unknown
    let result: unknown
    try {
      result = await hooks[name]?.(
        wrapper(),
        name === 'close' ? 1000 : hostileThrown(rng)
      )
    } catch (error) {
      threw = error
    }
    if (
      threw !== failure?.value ||
      (!failure && !scope.context.has(String(result)))
    ) {
      fail('response', `a socket's ${name} hook did not keep its own result`)
    }
    await sleep(rng.int(1, 50))
  }
  scope.start = Number.NaN
  await call('open')
  await times(rng.int(0, 3), () => call('message'))
  await call('close')
}
