import { Elysia, status as answer } from 'elysia'
import {
  HttpError,
  logixlysia,
  useLogger as currentLogger
} from '../../src/index'
import type {
  Logger,
  LogLevel,
  Options,
  RequestScopedLogger,
  Transport
} from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { LINK, ROOT } from './disk'
import { KEPT, MISSING_FILE, ODD, SECRETS, STALE_TIME, THROWN } from './payload'
import type { AppPlan, Op, Plan, Step, Visit } from './plan'
import { happens, mono } from './sim'
import type { Vendor } from './vendor'

export type Report = (invariant: string, detail: string) => void

/** One line the app must write, or may write when `maybe`. */
export interface Line {
  /** Whether nothing failed, so that the line names no error. */
  calm?: boolean
  /** Whether this is the one line that ends a request or a job. */
  final: boolean
  key: string
  level: LogLevel
  /** `false` where the race it lost decides the level or the last context. */
  sure: boolean
  start: number
  status?: number
  visible: 'maybe' | 'no' | 'yes'
}

/** One request, job or socket, with what its handler has done so far. */
export interface Run {
  id: number
  kept: { key: string; text: string }[]
  /** `useLogger()` is another request's, a limit that the docs name. */
  leaks: boolean
  lines: Line[]
  /** The last context token merged, which its next line has to carry. */
  merged: number
  requestId?: string | null
  start: number
}

export interface App {
  errors: { error: unknown; sink: string }[]
  /** The level of every line the transports were handed, in their order. */
  logged: Map<string, LogLevel>
  handled: Promise<void>[]
  late: { delivered: Set<string>; held: string[] } | undefined
  memory: MemoryTransport
  options: Options
  plan: AppPlan
  plugin: ReturnType<typeof logixlysia>
  promises: Promise<void>[]
  root: Elysia
  runs: Run[]
  /** The longest that a promise handed to `waitUntil` took. */
  slowestMs: number
  vendors: Vendor[]
}

const { promise: forever }: PromiseWithResolvers<never> =
  Promise.withResolvers()
/** `flushTimeoutMs` of every app. */
export const LATE = 60_000

let nextId = 0
export const newRun = (app: App): Run => {
  nextId += 1
  const run: Run = {
    id: nextId,
    kept: [],
    leaks: false,
    lines: [],
    merged: 0,
    start: mono()
  }
  app.runs.push(run)
  return run
}

const tokenOf = (run: Run): string => `c${run.id}r${run.merged}w`
export const mark = (run: Run): { ck: string } => {
  run.merged += 1
  return { ck: tokenOf(run) }
}
export const keyFor = (run: Run): string => tokenOf(run)

const TOKENS = /m\d+q\d+z|c\d+r\d+w|t\d+x/gu
/** The most telling token of a record: a message, else a context, else a path. */
export const keyOf = (text: string): string => {
  const tokens = text.match(TOKENS) ?? []
  return (
    tokens.find(token => token.startsWith('m')) ??
    tokens.find(token => token.startsWith('c')) ??
    tokens[0] ??
    ''
  )
}

/** The same for what a transport is handed, which may hold a value that throws. */
export const recordKey = (
  message: string,
  meta: Record<string, unknown> = {}
): string => {
  const { context, request } = meta as {
    context?: { ck?: unknown }
    request?: { url?: unknown }
  }
  return keyOf(`${message} ${String(context?.ck)} ${String(request?.url)}`)
}

const logFn = (log: RequestScopedLogger, level: LogLevel) =>
  ({
    DEBUG: log.debug,
    ERROR: log.error,
    INFO: log.info,
    WARNING: log.warn
  })[level]

const logStep = (run: Run, log: RequestScopedLogger, step: Step): void => {
  const level = step.level ?? 'INFO'
  const key = `m${run.id}q${run.lines.length}z`
  const odd = step.odd ? ODD[step.odd]?.() : undefined
  const kept = step.kept === undefined ? undefined : KEPT[step.kept]
  run.lines.push({
    final: false,
    key,
    level,
    start: run.start,
    sure: true,
    visible: 'yes'
  })
  if (kept) {
    run.kept.push({ key, text: kept[1] })
  }
  const secret = step.secret ? SECRETS[step.secret]?.() : undefined
  // The first pair of a form body is read only at the start of a string.
  const inText =
    typeof secret === 'string' && step.secret !== 'form' && run.id % 2 === 0
  const context = {
    ...kept?.[0](),
    ...(odd && { odd: { value: odd.value } }),
    ...(secret !== undefined && !inText && { note: secret })
  }
  logFn(log, level)(inText ? `${key} ${secret}` : key, context)
  odd?.mutate?.()
}

interface Scope {
  app: App
  /** Another app a handler can pass a request on to. */
  other?: App
  report: Report
}

const runSteps = async (
  scope: Scope,
  run: Run,
  log: RequestScopedLogger,
  steps: Step[],
  index = 0
): Promise<void> => {
  const step = steps[index]
  if (!step) {
    return
  }
  await happens()
  if (step.do === 'log') {
    logStep(run, log, step)
  } else if (step.do === 'als') {
    logStep(run, run.leaks ? log : currentLogger(), step)
  } else if (step.do === 'merge') {
    log.mergeContext(mark(run))
  } else if (step.do === 'forward' && scope.other) {
    run.leaks ||= !scope.other.plan.aot
    await makeVisit(
      { app: scope.other, report: scope.report },
      {
        chunks: 0,
        discard: false,
        end: 'json',
        head: false,
        hidden: false,
        op: 'visit',
        repeat: 1,
        route: 'r',
        steps: [{ do: 'log' }],
        vip: false
      }
    )
  } else if (step.do === 'fork') {
    const job = newRun(scope.app)
    const fork = async (): Promise<void> => {
      await log.fork(`t${job.id}x`, async own => {
        own.mergeContext(mark(job))
        await happens()
        logStep(job, own, { do: 'log' })
        endLine(job, 200, 'INFO')
      })
      settleRun(scope.app, job)
    }
    scope.app.handled.push(fork())
  }
  await runSteps(scope, run, log, steps, index + 1)
}

const endLine = (run: Run, status: number | undefined, level: LogLevel) => {
  const line: Line = {
    final: true,
    key: keyFor(run),
    level,
    start: run.start,
    status,
    sure: true,
    visible: 'yes'
  }
  run.lines.push(line)
  return line
}

const levelOf = (status: number): LogLevel => {
  if (status >= 500) {
    return 'ERROR'
  }
  return status >= 400 ? 'WARNING' : 'INFO'
}

interface Current {
  plan: Visit
  run: Run
  scope: Scope
}
/** What the handler of each path has to do, in the order the requests came. */
const waiting = new Map<string, Current[]>()
/** Paths whose errors the app answers with a redirect. */
const redirecting = new Set<string>()

export const resetRuns = (): void => {
  nextId = 0
  waiting.clear()
  redirecting.clear()
}

interface Context {
  log: RequestScopedLogger
  request: Request
  set: { headers: unknown; status?: number | string }
}

const thrownBy = (plan: Visit): unknown => THROWN[plan.thrown ?? 'error']?.()

const chunksOf = async function* chunksOf(
  { plan, run }: Current,
  log: RequestScopedLogger,
  index = 0
): AsyncGenerator<string> {
  await happens()
  if (index >= plan.chunks) {
    if (plan.thrown) {
      throw thrownBy(plan)
    }
    return
  }
  log.mergeContext(mark(run))
  yield `k${index};`
  yield* chunksOf({ plan, run } as Current, log, index + 1)
}

const eventsOf = (current: Current, log: RequestScopedLogger): Response => {
  const source = chunksOf(current, log)
  const body = new ReadableStream<Uint8Array>({
    cancel: async () => {
      await source.return(undefined)
    },
    pull: async controller => {
      try {
        const next = await source.next()
        if (next.done) {
          controller.close()
        } else {
          controller.enqueue(new TextEncoder().encode(next.value))
        }
      } catch (error) {
        controller.error(error)
      }
    }
  })
  return new Response(body, {
    headers: { 'content-type': 'text/event-stream' }
  })
}

const finish = (current: Current, { log, set }: Context): unknown => {
  const { plan, run } = current
  const text = `body${run.id}`
  switch (plan.end) {
    case 'created': {
      set.status = 201
      return text
    }
    case 'status': {
      return answer(418, text)
    }
    case 'response': {
      return new Response(text, { headers: { 'x-own': '1' }, status: 202 })
    }
    case 'throwError': {
      throw thrownBy(plan)
    }
    case 'throwHttp': {
      throw new HttpError(409, text)
    }
    case 'throwResponse': {
      throw new Response(text, { status: 403 })
    }
    case 'throwStatus':
    case 'redirect': {
      throw answer(410, text)
    }
    case 'generator': {
      return chunksOf(current, log)
    }
    case 'events': {
      return eventsOf(current, log)
    }
    case 'headersObject': {
      set.headers = { 'x-own': '1' }
      return text
    }
    case 'headersInstance': {
      set.headers = new Headers({ 'x-own': '1' })
      return text
    }
    case 'file': {
      return Bun.file(MISSING_FILE)
    }
    default: {
      return text
    }
  }
}

const handle = async (context: Context): Promise<unknown> => {
  const { log, request } = context
  const { pathname } = new URL(request.url)
  const current = waiting.get(pathname)?.shift() as Current
  const { plan, run, scope } = current
  log.mergeContext(mark(run))
  if (plan.vip) {
    log.mergeContext({ vip: true })
  }
  if (plan.discard) {
    log.discard()
  }
  await runSteps(scope, run, log, plan.steps)
  return finish(current, context)
}

/** Whether a request's outcome brings back what head sampling dropped. */
const isRescued = (app: AppPlan, plan: Visit, line: Line): boolean => {
  const status =
    line.level === 'ERROR' && (line.status ?? 500) < 400
      ? 500
      : (line.status ?? 500)
  return app.sampling?.tail === true && (plan.vip || status >= 500)
}

const show = (app: AppPlan, run: Run, rescued: boolean, hides = false) => {
  for (const line of run.lines) {
    const quiet = line.level === 'INFO' || line.level === 'DEBUG'
    if (
      hides ||
      (app.levels && !app.levels.includes(line.level)) ||
      (quiet && app.sampling?.rate === 0 && !rescued)
    ) {
      line.visible = 'no'
    } else if (quiet && app.sampling && !rescued) {
      line.visible = 'maybe'
    }
  }
}

/** Settles which lines a finished run shows; a job is judged by its status. */
export const settleRun = (app: App, run: Run): void => {
  const failed = run.lines.some(line => line.final && (line.status ?? 0) >= 500)
  show(app.plan, run, app.plan.sampling?.tail === true && failed)
}

/** What the server answers for a file that is not there. */
const FILE_STATUS = Bun.semver.satisfies(Bun.version, '>=1.5.0') ? 404 : 500

const STATUS: Partial<Record<Visit['end'], number>> = {
  created: 201,
  file: 200,
  redirect: 302,
  response: 202,
  status: 418,
  throwError: 500,
  throwHttp: 409,
  throwResponse: 403,
  throwStatus: 410
}

/** Elysia pulls the first value before it answers, so this fails like a throw. */
const failsAtOnce = (plan: Visit): boolean =>
  plan.end === 'generator' && plan.chunks === 0 && plan.thrown !== undefined

const expectedOf = (plan: Visit, aot: boolean): number => {
  if (plan.route === 'none') {
    return 404
  }
  if (plan.route === 'body') {
    // Elysia's own answer to a body that does not parse, without `aot`.
    return aot ? 400 : 500
  }
  return failsAtOnce(plan) ? 500 : (STATUS[plan.end] ?? 200)
}

interface Reading {
  aborted: boolean
  failed: boolean
  text: string
}

const read = async (
  reader: ReadableStreamDefaultReader<Uint8Array | string>,
  leave: () => void,
  abortAt: number | undefined,
  got: Reading,
  canWait: boolean,
  chunks = 0
): Promise<Reading> => {
  await happens()
  if (abortAt !== undefined && chunks >= abortAt) {
    got.aborted = true
    leave()
    if (canWait && abortAt === 1) {
      // A source that waits for ever would never see the server cancel it.
      return got
    }
    // The server cancels the body of a client that left, a moment later.
    await happens()
    try {
      await reader.cancel()
    } catch {
      // A body that failed first says so to whoever cancels it.
    }
    return got
  }
  try {
    const { done, value } = await reader.read()
    if (done) {
      return got
    }
    // Elysia leaves the encoding of a generator's text to the server.
    got.text +=
      typeof value === 'string' ? value : new TextDecoder().decode(value)
  } catch {
    got.failed = true
    return got
  }
  return read(reader, leave, abortAt, got, canWait, chunks + 1)
}

interface Served {
  current: Current
  got: Reading
  /** Whether the app's own handler was reached. */
  handled: boolean
  isStream: boolean
  response: Response
}

const checkAnswer = (served: Served): void => {
  const { current, got, handled, isStream, response } = served
  const { plan, run, scope } = current
  const { app, report } = scope
  const where = `request ${run.id} (${plan.route} ${plan.end})`
  const expected = expectedOf(plan, app.plan.aot)
  if (response.status !== expected) {
    report('response', `${where}: got ${response.status}, not ${expected}`)
  }
  if (app.plan.requestId && !run.requestId) {
    report('response', `${where}: the answer has no request id`)
  }
  if (!handled) {
    return
  }
  const own = plan.end === 'headersObject' || plan.end === 'headersInstance'
  if (own && response.headers.get('x-own') !== '1') {
    report('response', `${where}: the handler's own header is gone`)
  }
  const text = `body${run.id}`
  const plain = !isStream && expected < 300 && plan.end !== 'file'
  if (plain && got.text !== text) {
    report('response', `${where}: the body is '${got.text}', not '${text}'`)
  }
}

/** The status and level of the line that ends the request. */
const outcomeOf = (served: Served): { level: LogLevel; status: number } => {
  const { current, got, handled, isStream, response } = served
  const { plan } = current
  const { status } = response
  if (handled && plan.end === 'file') {
    // Bun finds out after Elysia answered; the line says what a client gets.
    return { level: levelOf(FILE_STATUS), status: FILE_STATUS }
  }
  if (handled && plan.end === 'redirect') {
    return { level: 'WARNING', status }
  }
  const broke = isStream && plan.thrown && !plan.head && !got.aborted
  return { level: broke ? 'ERROR' : levelOf(status), status }
}

const settleVisit = (served: Served, path: string): void => {
  const { current, handled, isStream } = served
  const { plan, run, scope } = current
  const { plan: own } = scope.app
  const { level, status } = outcomeOf(served)
  const line = endLine(run, status, level)
  if (!handled) {
    line.key = path.slice(path.lastIndexOf('/') + 1)
  }
  line.sure = !(isStream && (plan.head || plan.abortAt !== undefined))
  line.calm =
    line.sure && (level === 'INFO' || (handled && plan.end === 'throwResponse'))
  show(own, run, isRescued(own, plan, line), plan.route === 'skip')
  if (level === 'INFO' && handled && (plan.discard || plan.route === 'quiet')) {
    line.visible = 'no'
  }
  if (!line.sure && plan.thrown && plan.route !== 'skip') {
    // Whether the failure or the client came first decides what shows.
    for (const one of run.lines) {
      if (one.visible === 'no' && (one === line || own.sampling?.tail)) {
        one.visible = 'maybe'
      }
    }
  }
}

const visitOnce = async (
  scope: Scope,
  plan: Visit,
  request: Request,
  path: string,
  leave: () => void
): Promise<void> => {
  const run = newRun(scope.app)
  const current = { plan, run, scope }
  const handled = plan.route !== 'none' && plan.route !== 'body'
  if (handled) {
    waiting.set(path, [...(waiting.get(path) ?? []), current])
    if (plan.end === 'redirect') {
      redirecting.add(path)
    }
  }
  let response: Response
  try {
    response = await scope.app.root.handle(request)
  } catch (error) {
    scope.report('response', `handle() rejected with ${String(error)}`)
    return
  }
  run.requestId = response.headers.get('x-request-id')
  const isStream =
    handled &&
    !failsAtOnce(plan) &&
    (plan.end === 'events' || plan.end === 'generator')
  const got: Reading = { aborted: false, failed: false, text: '' }
  // A HEAD answer's body is neither read nor cancelled by the runtime.
  if (!plan.head && response.body && plan.end !== 'file') {
    await read(
      response.body.getReader(),
      leave,
      isStream ? plan.abortAt : undefined,
      got,
      plan.repeat === 1
    )
  }
  const served = { current, got, handled, isStream, response }
  checkAnswer(served)
  settleVisit(served, path)
}

const repeat = async (
  times: number,
  work: () => Promise<void>
): Promise<void> => {
  if (times > 0) {
    await work()
    await happens()
    await repeat(times - 1, work)
  }
}

export const makeVisit = async (scope: Scope, plan: Visit): Promise<void> => {
  const controller = new AbortController()
  const hidden = plan.hidden && plan.route === 'r' ? 'p' : plan.route
  const path = `/${hidden}/t${nextId + 1}x`
  const init: RequestInit = { method: 'GET', signal: controller.signal }
  if (plan.route === 'body') {
    init.body = '{"broken'
    init.headers = { 'content-type': 'application/json' }
    init.method = 'POST'
  } else if (plan.head && plan.route !== 'none') {
    init.method = 'HEAD'
  }
  const request = new Request(`http://app.test${path}?a=1`, init)
  const leave = (): void => controller.abort()
  if (plan.abortAt === -1) {
    scope.app.handled.push(
      (async () => {
        await happens()
        leave()
      })()
    )
  }
  await repeat(plan.route === 'body' ? 1 : plan.repeat, () =>
    visitOnce(scope, plan, request, path, leave)
  )
}

export const runJob = async (
  scope: Scope,
  { fails, steps }: Extract<Op, { op: 'job' }>
): Promise<void> => {
  const run = newRun(scope.app)
  const boom = new Error('job failed')
  try {
    await scope.app.plugin.runJob(`t${run.id}x`, async log => {
      log.mergeContext(mark(run))
      await runSteps(scope, run, log as RequestScopedLogger, steps)
      endLine(run, fails ? 500 : 200, fails ? 'ERROR' : 'INFO')
      if (fails) {
        throw boom
      }
    })
  } catch (error) {
    if (error !== boom) {
      scope.report('response', `a job rejected with ${String(error)}`)
    }
  }
  settleRun(scope.app, run)
}

type Call = Extract<Op, { op: 'socket' }>['calls'][number]

const isFailure = (call: Call): boolean =>
  call === 'fail' || call === 'failLater'

/** A socket as Elysia hands it to the hooks, without a server below it. */
export const runSocket = async (
  { app, report }: Scope,
  calls: Call[]
): Promise<void> => {
  const run = newRun(app)
  const { logger } = app.plugin.store as unknown as { logger: Logger }
  const boom = new Error('hook failed')
  const ws = {
    data: { request: new Request(`http://app.test/ws/t${run.id}x`) },
    id: `ws${run.id}`
  }
  const failLater = async (): Promise<never> => {
    await happens()
    throw boom
  }
  const hookFor = (call: Call) => (): unknown => {
    logger.mergeContext(ws, mark(run))
    const line = endLine(run, isFailure(call) ? undefined : 200, 'INFO')
    line.final = false
    if (call === 'ok') {
      return
    }
    if (call === 'later') {
      return happens()
    }
    line.level = 'ERROR'
    if (call === 'fail') {
      throw boom
    }
    return failLater()
  }
  const invoke = async (name: string, call: Call): Promise<void> => {
    const hooks = app.plugin.wrapWs(`/ws/t${run.id}x`, {
      [name]: hookFor(call)
    }) as unknown as Record<string, (...args: unknown[]) => unknown>
    let thrown: unknown
    try {
      await hooks[name]?.(ws, name === 'close' ? 1000 : 'hello')
    } catch (error) {
      thrown = error
    }
    if ((thrown === boom) !== isFailure(call)) {
      report('response', `the ${name} hook ended with ${String(thrown)}`)
    }
  }
  await invoke('open', 'ok')
  const callFrom = async (index: number): Promise<void> => {
    const call = calls[index]
    if (call) {
      await happens()
      await invoke('message', call)
      await callFrom(index + 1)
    }
  }
  await callFrom(0)
  await invoke('close', calls.at(-1) ?? 'ok')
  settleRun(app, run)
}

/** A failed send also rejects what `log()` returned to its caller. */
const settle = async (work: Promise<void> | void): Promise<void> => {
  try {
    await work
  } catch {
    // Counted by `onDropped`.
  }
}

/** Hands an entry to the transports themselves, with a time that then changes. */
export const logDirect = (app: App, invalid: boolean): void => {
  const run = newRun(app)
  const key = `m${run.id}q0z`
  // An `ERROR`, which every `minLevel` accepts.
  run.lines.push({
    final: false,
    key,
    level: 'ERROR',
    start: Number.NaN,
    sure: true,
    visible: 'yes'
  })
  for (const { transport } of [
    { transport: app.memory as Transport },
    ...app.vendors
  ]) {
    const time = invalid ? new Date(Number.NaN) : new Date()
    app.late?.delivered.add(key)
    app.logged.set(key, 'ERROR')
    settle(transport.log('ERROR', key, {}, { time }))
    time.setTime(STALE_TIME)
  }
}

const hostileTransports = (app: App): Transport[] => {
  const made: Record<AppPlan['hostile'][number], () => Transport> = {
    late: () => {
      const late = { delivered: new Set<string>(), held: [] as string[] }
      app.late = late
      return {
        flush: () => {
          for (const key of late.held.splice(0)) {
            late.delivered.add(key)
          }
        },
        log: async (_level, message, meta) => {
          const key = recordKey(message, meta)
          await happens()
          late.held.push(key)
        }
      }
    },
    minLevel: () => ({
      get minLevel(): LogLevel {
        // The plugin checks it once when it is created.
        if (app.root) {
          throw new Error('hostile minLevel')
        }
        return 'DEBUG'
      },
      log: () => Promise.resolve()
    }),
    number: () => ({ log: (() => 5) as unknown as Transport['log'] }),
    rejects: () => ({
      flush: () => Promise.reject(new Error('hostile flush')),
      log: () => Promise.reject(new Error('hostile log'))
    }),
    throws: () => ({
      log: () => {
        throw new Error('hostile log')
      }
    }),
    time: () => ({
      log: (_level, _message, _meta, details) => {
        details?.time.setTime(STALE_TIME)
      }
    })
  }
  const stuck: Transport[] = app.plan.stuck
    ? [{ flush: () => forever, log: () => forever }]
    : []
  return [...app.plan.hostile.map(name => made[name]()), ...stuck]
}

const witness = (app: App): Transport => ({
  log: (level, message, meta) => {
    app.logged.set(recordKey(message, meta), level)
  }
})

/** The log file of an app, with its symlinks followed. */
export const liveFile = (plan: Plan, index: number): string =>
  `${ROOT}/logs/app${plan.oneFile ? '' : index}.log`

const timePromise = async (app: App, work: Promise<void>): Promise<void> => {
  const startedAt = mono()
  await work
  app.slowestMs = Math.max(app.slowestMs, mono() - startedAt)
}

const optionsFor = (app: App, plan: Plan, index: number): Options => {
  const { plan: own } = app
  const { sampling } = own
  const config: NonNullable<Options['config']> = {
    autoRedact: own.autoRedact,
    consoleFormat: own.json ? 'json' : 'text',
    fileFormat: own.fileFormat,
    flushTimeoutMs: LATE,
    logFilePath:
      plan.oneFile && index === 1 ? `${LINK}/app.log` : liveFile(plan, index),
    logFilter: {
      accessLine: { exclude: ['/quiet/**'] },
      exclude: ['/skip/**'],
      level: own.levels
    },
    logRotation: own.rotation,
    requestId: own.requestId,
    showStartupMessage: false,
    transports: [
      ...hostileTransports(app),
      ...(app.vendors.length > 0 ? [witness(app)] : []),
      app.memory,
      ...app.vendors.map(({ transport }) => transport)
    ],
    useAsyncLocalStorage: own.storage,
    useColors: false
  }
  if (sampling) {
    config.sampling = {
      head: { DEBUG: sampling.rate, INFO: sampling.rate },
      tail: sampling.tail
        ? {
            keep: ({ context }) =>
              context.vip === true ||
              (plan.hooksFail
                ? (Promise.reject(new Error('hostile keep')) as never)
                : false),
            status: 500
          }
        : undefined
    }
  }
  if (!own.silent) {
    config.onError = ({ error, sink }) => {
      app.errors.push({ error, sink })
      if (plan.hooksFail) {
        return Promise.reject(new Error('hostile onError')) as never
      }
    }
  }
  if (plan.end === 'frozen') {
    config.waitUntil = promise => {
      app.promises.push(timePromise(app, promise))
      if (plan.hooksFail) {
        throw new Error('hostile waitUntil')
      }
    }
  }
  return { config }
}

const parse = ({ body }: { body: unknown }): unknown => body

const mount = (app: App): Elysia => {
  const hiddenPromise = (context: Context): unknown => handle(context)
  return new Elysia({ aot: app.plan.aot })
    .use(app.plugin)
    .onError(({ code, request, set }) => {
      const { pathname } = new URL(request.url)
      if (redirecting.has(pathname) && code !== 'NOT_FOUND') {
        set.status = 302
        return 'moved'
      }
    })
    .all('/r/:id', handle as never)
    .all('/p/:id', hiddenPromise as never)
    .all('/quiet/:id', handle as never)
    .all('/skip/:id', handle as never)
    .post('/body/:id', parse as never) as unknown as Elysia
}

export const makeApp = (plan: Plan, index: number, vendors: Vendor[]): App => {
  const own = plan.apps[index] as AppPlan
  const app = {
    errors: [],
    logged: new Map(),
    handled: [],
    late: undefined,
    memory: createMemoryTransport({ maxRecords: 100_000 }),
    plan: own,
    promises: [],
    runs: [],
    slowestMs: 0,
    vendors: own.vendors.map(at => vendors[at] as Vendor)
  } as unknown as App
  for (const vendor of app.vendors) {
    vendor.logged = () => app.logged.size
  }
  app.options = optionsFor(app, plan, index)
  app.plugin = logixlysia(app.options)
  app.root = mount(app)
  return app
}
