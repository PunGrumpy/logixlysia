// Sessions of users who want the logger to fail. An attacker sends text that
// forges lines, hides secrets and costs time, and a developer runs two plugin
// instances with every transport, sampling and a tiny `maxSize` at once.
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { Elysia, status as answer } from 'elysia'
import type { AnyElysia } from 'elysia'
import { createAxiomTransport } from '../../src/axiom'
import { createBetterStackTransport } from '../../src/better-stack'
import { createClickHouseTransport } from '../../src/clickhouse'
import { createDatadogTransport } from '../../src/datadog'
import { withRedaction } from '../../src/desertant'
import {
  geoEnricher,
  traceparentEnricher,
  userAgentEnricher
} from '../../src/enrichers'
import { createHyperDXTransport } from '../../src/hyperdx'
import { flushLogixlysia, logixlysia } from '../../src/index'
import type { Options } from '../../src/interfaces'
import { createLokiTransport } from '../../src/loki'
import { createOtlpTransport } from '../../src/otlp'
import {
  createPostHogLogsTransport,
  createPostHogTransport
} from '../../src/posthog'
import { createSentryTransport } from '../../src/sentry'
import { createMemoryTransport } from '../../src/testing'
import { dice } from './model'
import type { Json } from './sinks'

const { values } = parseArgs({
  options: {
    seed: { type: 'string' },
    seeds: { default: '100', type: 'string' },
    start: { default: '1', type: 'string' }
  }
})
const single = values.seed !== undefined
const print = (text: string): boolean => process.stdout.write(`${text}\n`)
const HOME = mkdtempSync(path.join(tmpdir(), 'logixlysia-hostile-'))
process.on('exit', () => rmSync(HOME, { force: true, recursive: true }))

type Dice = ReturnType<typeof dice>

const CORE = 'Zk7hunterQx'
const CARD = '4242424242424242'
/** Text that `autoRedact` masks wherever it stands. */
const SHAPES = [
  `Bearer ${CORE}9f`,
  `postgres://app:${CORE}@db.example/x`,
  `GET /cb?a=1&access_token=${CORE} failed`,
  `ghp_${CORE}${'a1'.repeat(13)}`,
  `eyJhbGciOiJIUzI1NiJ9.eyJ${CORE}.${'c'.repeat(43)}`,
  `eyJhbGciOiJub25lIn0.eyJ${CORE}.`,
  `eyJhbGciOiJkaXIifQ..${CORE}aaaaa.${CORE}bbbbb.${CORE}ccccc`,
  `${CORE}@mail.example`,
  `${CORE}\u00E9@m\u00FCller.example`,
  CARD
] as const
/** Text that it masks by the name in it, and only in what an error says. */
const NAMED = [
  `password=${CORE}`,
  `db_password = '${CORE} x'`,
  `{"client_secret":"${CORE}"}`,
  `{\\"token\\":\\"${CORE}\\"}`
] as const
/** Values that hide one behind a name, at a place only a walk finds. */
const HIDDEN: ((secret: string) => unknown)[] = [
  s => ({ a: [{ b: { apiKey: s } }], password: s }),
  s => new Map([['session_token', { v: s }]]),
  s => ({
    get nested() {
      return { DB_PASSWORD: s }
    }
  }),
  s => ({ toJSON: () => ({ clientSecret: s }) }),
  s => Object.assign(new Error('denied'), { headers: { authorization: s } }),
  s => new Error('outer', { cause: { token: s } }),
  s => new AggregateError([{ secret: s }], 'many'),
  s => Object.assign(Object.create(null), { 'x-api-key': [s] }),
  s => ({
    password: s,
    toJSON() {
      return this
    }
  }),
  s =>
    Object.defineProperty(new Error('lazy'), 'cause', {
      get: () => ({ token: s })
    }),
  s => Object.assign(() => 0, { toJSON: () => ({ secret: s }) }),
  s => Object.assign(new Uint8Array(1), { toJSON: () => ({ secret: s }) }),
  s => ({ $password: s, '@api_key': s }),
  s => new Headers({ cookie: `sid=${s}` }),
  s => new URL(`https://app:${s}@host.example/?api_key=${s}`)
]
/** Text that tries to look like a line, a field, a stack frame or a colour. */
const FORGED = [
  '\n2026-01-01T00:00:00.000Z INFO  GET /admin 200 1.00ms forged',
  '\r\n{"level":"INFO","message":"forged"}',
  '","level":"ERROR","forged":"',
  '\n  \u2514\u2500 error.code  FORGED',
  '\n    at forged (/forged/a.ts:1:1)',
  '\u001B[2J\u001B[31m',
  '\u001B]0;title\u0007',
  '\u009B31m',
  '\u0000',
  '\u0085',
  '\u2028',
  '\u2029',
  '\u202E',
  '\uFEFF',
  '\uD83D',
  '%0a%1b[2J',
  '{message}{ip}{context}',
  "$&$'",
  '__proto__',
  '\\u001b\\n'
] as const
/** Units that a pattern with a nested or an open-ended repeat pays for. */
const BURNING = [
  'a',
  'a.',
  '@a.',
  '://',
  'x://u:p@h',
  'token=',
  '"password":"',
  '\\"',
  'eyJa.',
  '1:',
  '4 ',
  '; ',
  '?a=b&',
  '/a',
  '\n    at ',
  '='.repeat(9),
  ' '.repeat(9)
] as const
const BURN_LENGTH = 32_000
/** CPU, not time. A quadratic scan of this text takes seconds. */
const BURN_MS = 400

const LINE =
  /^\d{4}-\d\d-\d\dT[\d:.]+Z +(?:DEBUG|ERROR|INFO|WARN(?:ING)?) +[A-Z]+ +\S/u
const CONTROL =
  /[\p{Cc}\u061C\u200B\u200E\u200F\u2028-\u202E\u2060\u2066-\u2069\uFEFF]/u
/** What JSON may hold raw, and a reader of lines takes for the end of one. */
const ENDS_A_LINE = /[\u0085\u2028\u2029]/u

interface Bodies {
  sink: string
  text: string
}
let bodies: Bodies[] = []
let shown: string[] = []
let replies: (() => Response)[] = []

globalThis.fetch = (async (input: string, init: RequestInit) => {
  await Promise.resolve()
  const { body } = init
  const text =
    typeof body === 'string' ? body : String(gunzipSync(body as Uint8Array))
  bodies.push({ sink: new URL(input).pathname, text })
  return replies[bodies.length % replies.length]?.() ?? Response.json({})
}) as unknown as typeof fetch
const show = (...args: unknown[]): void => {
  shown.push(args.map(String).join(' '))
}
for (const method of ['debug', 'error', 'info', 'log', 'warn'] as const) {
  console[method] = show
}

const at = (name: string): string => `http://vendor.localhost/${name}`

const everyTransport = (roll: Dice) => {
  const options = {
    flushIntervalMs: roll.pick(0, 1, 5000),
    maxBatchSize: roll.pick(1, 3, 50),
    onError: () => null,
    retries: roll.int(0, 2)
  }
  return [
    createAxiomTransport({
      ...options,
      apiKey: 'k',
      baseUrl: at('axiom'),
      dataset: 'd'
    }),
    createBetterStackTransport({
      ...options,
      endpoint: at('betterstack'),
      sourceToken: 'k'
    }),
    createClickHouseTransport({ ...options, url: at('clickhouse') }),
    createDatadogTransport({ ...options, apiKey: 'k' }),
    createHyperDXTransport({
      ...options,
      apiKey: 'k',
      endpoint: at('hyperdx')
    }),
    createLokiTransport({ ...options, url: at('loki') }),
    createOtlpTransport({ ...options, endpoint: at('otlp') }),
    createPostHogTransport({ ...options, apiKey: 'k', host: at('posthog') }),
    createPostHogLogsTransport({ ...options, apiKey: 'k', host: at('logs') }),
    createSentryTransport({
      ...options,
      dsn: 'http://k@vendor.localhost/1',
      issues: true
    }),
    withRedaction(
      createAxiomTransport({
        ...options,
        apiKey: 'k',
        baseUrl: at('desertant'),
        dataset: 'd'
      }),
      { redaction: text => Promise.resolve({ redactedText: text }) },
      { onError: () => null }
    ),
    {
      log: () => {
        throw new Error('a transport that always fails')
      }
    }
  ]
}

const SAMPLING = [
  undefined,
  { head: { INFO: 0 } },
  { head: { ERROR: 0, INFO: 0, WARNING: 0 }, tail: { status: 400 } }
] as const

/** One of the two plugin instances. Both may write to the same file. */
const instance = (roll: Dice, dir: string, name: string, format?: Json) => {
  const memory = createMemoryTransport({ maxRecords: 10_000 })
  const fileFormat = format ?? roll.pick('json', 'text')
  const file = `${dir}/${format ? 'one' : name}.log`
  const sampling = roll.pick(...SAMPLING)
  const options: Options = {
    config: {
      autoRedact: true,
      consoleFormat: roll.pick('json', 'text'),
      contextDepth: roll.pick(1, 2, 6),
      customLogFormat: roll.pick(
        undefined,
        '{now} {level} {method} {pathname} {ip} {status} {message} {context}'
      ),
      disableInternalLogger: roll.chance(0.2),
      enrichers: [userAgentEnricher(), geoEnricher(), traceparentEnricher()],
      fileFormat,
      ip: roll.chance(0.5),
      logErrorPayload: roll.chance(0.5),
      logFilePath: file,
      logFilter: { exclude: ['/*/*/skip-*/**/x*y'] },
      logQueryParams: roll.chance(0.5),
      logRotation: {
        compress: roll.chance(0.5),
        maxSize: roll.pick(300, 5000)
      },
      onError: () => null,
      redactKeys: ['x-mine'],
      redactPatterns: [/mine-\w+/gu],
      requestId: roll.chance(0.5),
      sampling,
      showContextTree: roll.chance(0.7),
      showStartupMessage: false,
      transports: [memory, ...everyTransport(roll)],
      useColors: false
    }
  }
  return { file, fileFormat, memory, options, sampling }
}
type Instance = ReturnType<typeof instance>

const garbage = (roll: Dice, length: number): string => {
  const unit = `${roll.pick(...BURNING)}${roll.chance(0.3) ? roll.pick(...BURNING) : ''}`
  const end = roll.pick('', '!', '\n', '"')
  return `${unit.repeat(Math.ceil(length / unit.length))}${end}`
}
const attack = (roll: Dice, secrets: readonly string[]): string =>
  Array.from({ length: roll.int(1, 5) }, () =>
    roll.chance(0.4)
      ? ` ${roll.pick(...secrets)} `
      : roll.pick<string>(...FORGED, 'text')
  ).join('')

type Act = (text: string, hidden: unknown, log?: Json) => unknown
const raise = (value: unknown): never => {
  throw value
}
const ACTS: Record<string, Act> = {
  cause: text => raise(new Error('m', { cause: new Error(text) })),
  code: text => raise(Object.assign(new Error('m'), { code: text, why: text })),
  fork: (text, _, log) => log?.fork(text, () => null),
  hidden: (_, hidden, log) => log?.info('note', { hidden }),
  key: (text, _, log) => log?.info('note', { [text]: { [text]: 1 } }),
  merge: (text, hidden, log) => log?.mergeContext({ hidden, text }),
  message: (text, _, log) => log?.warn(text),
  name: text => raise(Object.assign(new Error('m'), { name: text })),
  stack: text =>
    raise(Object.assign(new Error(text), { stack: `Error: ${text}\n${text}` })),
  status: text => answer(422, text),
  string: raise,
  thrown: (text, hidden) =>
    raise(Object.assign(new Error(text), { detail: hidden })),
  value: (text, _, log) =>
    log?.error('note', { list: [text], map: new Map([['k', text]]), text })
}
/** The acts whose text is the text of an error. */
const TOLD = new Set(['cause', 'stack', 'string', 'thrown'])
/** What a text may hide. A key is printed as it is, and says so in the docs. */
const secretsOf = (act: string): readonly string[] => {
  if (act === 'key') {
    return ['no secret']
  }
  return TOLD.has(act) ? [...SHAPES, ...NAMED] : SHAPES
}
const FAILED = new Set([...TOLD, 'code', 'name'])

const visitOf = (roll: Dice, id: number) => {
  const act = roll.pick(...Object.keys(ACTS))
  return {
    act,
    hidden: roll.pick(...HIDDEN)(CORE),
    id,
    /** Puts an escape that cannot be decoded in front of the text in the URL. */
    isBroken: roll.chance(0.2),
    module: roll.pick(0, 1),
    said: attack(roll, secretsOf(act)),
    sent: attack(roll, SHAPES),
    skipped: roll.chance(0.1)
  }
}
type Visit = ReturnType<typeof visitOf>

/**
 * The app, with its plugin instances or with none. Two modules with an instance
 * each log their own routes. On one app Elysia keeps the first instance only.
 */
const appWith = (
  visits: Visit[],
  plugins: AnyElysia[],
  isStacked: boolean
): AnyElysia => {
  const routes = [0, 1].map(module =>
    new Elysia({ prefix: `/${module}` })
      .use(isStacked ? [] : (plugins[module] ?? []))
      .all('/:id/*', ({ log, params }: Json) => {
        const { act, hidden, said } = visits[Number(params.id)] as Visit
        const made = ACTS[act]?.(said, hidden, log)
        return act === 'status' ? made : 'ok'
      })
  )
  return new Elysia().use(isStacked ? plugins : []).use(routes)
}

/**
 * What a header may hold of `text`. A client can send the rest escaped. Bun 1.3
 * takes an accent only in a string with one byte for each letter, as
 * `toString()` makes one.
 */
const headerText = (text: string): string =>
  Buffer.from(
    text.replaceAll(/[^\u0020-\u007E\u00A1-\u00FF]/gu, ' '),
    'latin1'
  ).toString('latin1')

const send = async (app: AnyElysia, visit: Visit) => {
  const { id, isBroken, module, sent, skipped } = visit
  const city = encodeURIComponent(sent.toWellFormed())
  const text = `${isBroken ? '%zz' : ''}${city}`
  const rest = skipped ? `skip-me/${text}/x${text}y` : `p/${text}`
  const url = `http://localhost/${module}/${id}/${rest}?q=${text}&token=${CORE}`
  const response = await app.handle(
    new Request(url, {
      headers: {
        authorization: `Bearer ${CORE}`,
        'cf-ipcity': city,
        referer: `/a?token=${CORE}&${headerText(sent)}`,
        'user-agent': headerText(sent),
        'x-forwarded-for': headerText(sent),
        'x-mine': CORE,
        'x-request-id': headerText(sent)
      }
    })
  )
  const { status } = response
  const { 'x-request-id': _, ...headers } = Object.fromEntries(response.headers)
  return { body: await response.text(), headers, status }
}

const textOf = (file: string): string[] => {
  const [dir, name] = [path.dirname(file), path.basename(file)]
  return (existsSync(dir) ? readdirSync(dir) : [])
    .filter(each => each.startsWith(name))
    .map(each => {
      const bytes = readFileSync(path.join(dir, each))
      return String(each.endsWith('.gz') ? gunzipSync(bytes) : bytes)
    })
}

/** Text with a tree under a line is one record, and a line in a file is one. */
const recordsIn = (texts: string[], isTree: boolean): string[] => {
  const lines = texts.flatMap(text => text.split('\n')).filter(Boolean)
  return isTree
    ? lines.filter(line => !/^ {2}[\u251C\u2514]\u2500 /u.test(line))
    : lines
}

const forgedIn = (lines: string[]): string | undefined =>
  lines.find(line => {
    if (!line.startsWith('{')) {
      return !LINE.test(line) || CONTROL.test(line)
    }
    try {
      JSON.parse(line)
      return ENDS_A_LINE.test(line)
    } catch {
      return true
    }
  })

interface Failure {
  detail: string
  invariant: string
}

const count = (from: Instance[]): number =>
  from.reduce((sum, { memory }) => sum + memory.records.length, 0)

const session = async (seed: number): Promise<Failure[]> => {
  const roll = dice(seed)
  const failures: Failure[] = []
  const fail = (invariant: string, detail: unknown): void => {
    failures.push({ detail: Bun.inspect(detail).slice(0, 600), invariant })
  }
  const dir = `${HOME}/${seed}`
  const shared = roll.chance(0.4) ? roll.pick('json', 'text') : undefined
  const isStacked = roll.chance(0.3)
  const both = ['a', 'b'].map(name => instance(roll, dir, name, shared))
  bodies = []
  shown = []
  replies = roll.pick(
    [() => Response.json({})],
    [
      () => Response.json({}),
      () => new Response('', { headers: { 'retry-after': '0' }, status: 429 }),
      () => new Response('', { status: 413 }),
      () => raise(new Error('connection reset'))
    ]
  )
  const visits = Array.from({ length: roll.int(3, 9) }, (_, id) =>
    visitOf(roll, id)
  )
  const plugins = both.map(({ options }) => logixlysia(options))
  const app = appWith(visits, plugins, isStacked)
  const twin = appWith(visits, [], isStacked)
  const jobs = roll.chance(0.3) ? [attack(roll, SHAPES)] : []
  await Promise.all(
    visits.map(async visit => {
      const [seen, plain] = [await send(app, visit), await send(twin, visit)]
      if (!isDeepStrictEqual(seen, plain)) {
        fail('answer', { act: visit.act, plain, seen })
      }
    })
  )
  await Promise.all(jobs.map(name => plugins[0]?.runJob(name, () => null)))
  await Promise.all(both.map(({ options }) => flushLogixlysia(options)))

  for (const [index, { memory, sampling }] of both.entries()) {
    for (const { act, id, module, skipped } of visits) {
      const kept = memory.filter(
        ({ path: route, status }) =>
          status !== undefined &&
          route?.startsWith(`/${module}/${id}/`) === true
      )
      const isOwn = index === (isStacked ? 0 : module)
      const isGood = act !== 'status' && !FAILED.has(act)
      const expected = !isOwn || skipped || (sampling && isGood) ? 0 : 1
      if (kept.length !== expected) {
        fail('access', { act, expected, id, index, isStacked, kept, sampling })
      }
    }
  }

  const printed = both.filter(
    ({ options }) => !options.config?.disableInternalLogger
  )
  const sinks = [
    { lines: recordsIn(shown, true), name: 'console', owed: count(printed) },
    ...[...new Set(both.map(({ file }) => file))].map(file => ({
      lines: recordsIn(textOf(file), false),
      name: path.basename(file),
      owed: count(both.filter(each => each.file === file))
    }))
  ]
  for (const { lines, name, owed } of sinks) {
    if (lines.length !== owed) {
      fail('lines', { lines: lines.length, name, owed })
    }
    const forged = forgedIn(lines)
    if (forged !== undefined) {
      fail('forged', { forged, name })
    }
  }
  const memories = both.map(({ memory }) => ({
    sink: 'memory',
    text: Bun.inspect(memory.records, { depth: 20 })
  }))
  const files = sinks.map(({ lines, name }) => ({
    sink: name,
    text: lines.join('\n')
  }))
  for (const { sink, text } of [...bodies, ...memories, ...files]) {
    for (const secret of [CORE, CARD]) {
      const place = text.indexOf(secret)
      if (place !== -1) {
        fail('secret', {
          sink,
          text: text.slice(Math.max(0, place - 160), place + 40)
        })
      }
    }
  }
  if (single) {
    print(
      Bun.inspect({ isStacked, options: both.map(({ options }) => options) })
    )
    print(Bun.inspect({ sinks, visits }))
  }

  // Last, so that the lines above are those of the visits.
  const text = garbage(roll, BURN_LENGTH)
  const burning: Visit = {
    act: roll.pick('cause', 'key', 'merge', 'message', 'stack', 'value'),
    hidden: 0,
    id: 0,
    isBroken: false,
    module: 0,
    said: text,
    sent: text,
    skipped: roll.chance(0.5)
  }
  visits[0] = burning
  const before = process.cpuUsage()
  await send(app, burning)
  await Promise.all(
    both.map(({ options }) => flushLogixlysia(options, { close: true }))
  )
  const { system, user } = process.cpuUsage(before)
  const ms = (system + user) / 1000
  if (ms > BURN_MS) {
    fail('burn', { act: burning.act, ms, text: text.slice(0, 40) })
  }
  rmSync(dir, { force: true, recursive: true })
  return failures
}

let loose = 0
process.on('unhandledRejection', error => {
  loose += 1
  print(`FAIL unhandled rejection ${Bun.inspect(error)}`)
})
const first = Number(values.seed ?? values.start)
const seeds = Array.from(
  { length: single ? 1 : Number(values.seeds) },
  (_, index) => first + index
)
let failed = 0
const started = performance.now()
for await (const seed of seeds) {
  const failures = await session(seed)
  failed += failures.length > 0 ? 1 : 0
  for (const { detail, invariant } of failures) {
    print(
      `FAIL seed=${seed} invariant=${invariant} ${detail.replaceAll(/\s+/gu, ' ')}`
    )
  }
}
const seconds = ((performance.now() - started) / 1000).toFixed(1)
print(`SUMMARY sessions=${seeds.length} failed=${failed} seconds=${seconds}`)
process.exit(failed + loose > 0 ? 1 : 0)
