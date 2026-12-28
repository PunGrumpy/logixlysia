import { dlopen } from 'bun:ffi'
import { writeSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { Elysia } from 'elysia'
import { createHttpTransport } from '../../src/adapters/shared'
import * as axiom from '../../src/axiom'
import * as betterstack from '../../src/better-stack'
import * as clickhouse from '../../src/clickhouse'
import * as datadog from '../../src/datadog'
import * as hyperdx from '../../src/hyperdx'
import { flushLogixlysia, logixlysia } from '../../src/index'
import type { Options, Transport } from '../../src/interfaces'
import * as loki from '../../src/loki'
import * as otlp from '../../src/otlp'
import * as posthog from '../../src/posthog'
import * as sentry from '../../src/sentry'
import { mount } from './app'
import { safe, SECRET } from './plan'
import type { Json, Life } from './plan'

/** One process: a server for each tenant, each on a log directory of its own. */
const orders = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const { value } = await orders.next()
const { death, tenants, vendor }: Json = JSON.parse(value ?? '')
/** `console.log` on Bun drops what a full pipe does not take at once. */
const write = (bytes: Buffer): number => safe(() => writeSync(1, bytes)) ?? 0
const parent = process.ppid
const print = (text: unknown): void => {
  let rest = Buffer.from(`${text}\n`)
  // An orphan has nobody to tell.
  while (rest.length > 0 && process.ppid === parent) {
    rest = rest.subarray(write(rest))
  }
}
for (const method of ['debug', 'error', 'info', 'log', 'warn'] as const) {
  console[method] = print
}
/** The ledger: what this process knew, on its stdout before it could die. */
const tell = (tenant: number, ...facts: unknown[]): void =>
  print(`@${JSON.stringify([tenant, ...facts])}`)
process.on('unhandledRejection', error => tell(-1, 'crash', String(error)))
process.on('uncaughtException', error => tell(-1, 'crash', String(error)))
// The wait before a retry has no option, so the time it takes is cut short.
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = ((work: () => void, ms = 0) =>
  realTimeout(work, ms > 120 && ms < 760 ? ms / 20 : ms)) as typeof setTimeout
// Datadog's host is fixed and nothing may leave this machine, so the API key
// says which vendor its requests are for.
const realFetch = globalThis.fetch
globalThis.fetch = ((input: string, init?: RequestInit) => {
  const to = (init?.headers as Json)?.['DD-API-KEY']
  return realFetch(to ? `${vendor}/${to}` : input, init)
}) as typeof fetch
const sampling = { head: { DEBUG: 0, INFO: 0 }, tail: { status: 500 } }
const filter = { accessLine: { exclude: ['/quiet/*'] }, exclude: ['/skip/**'] }
const posthoglogs = { create: posthog.createPostHogLogsTransport }
const http = {
  create: (options: Json) =>
    createHttpTransport({
      body: JSON.stringify,
      headers: {},
      name: 'http',
      options,
      rejected: answer => ({ count: (answer as Json).failed }),
      url: options.url.replace('//', `//u:${SECRET}@`)
    })
}
const LOGS = { axiom, betterstack, clickhouse, datadog, hyperdx, loki }
const VENDORS: Json = { ...LOGS, http, otlp, posthog, posthoglogs, sentry }
const adapterOf = (name: string, options: Json): Transport => {
  const makers = Object.entries(VENDORS[name] as Record<string, Json>)
  const [, make] = makers.find(([key]) => /^create(?!.*Logs)/u.test(key)) ?? []
  return make({ ...options, compression: 'gzip' })
}
/** What hooks and transports of an app that fails do: nothing may follow. */
const broken = (_: unknown): never =>
  Promise.reject(new Error('spoiled')) as never
const boot = ({ dir, key, life }: Json, me: number) => {
  const { config, phases } = life as Life
  const { aot, queue, rotate, sample } = config
  const ops = phases.flatMap(phase => phase.ops)
  const hook = (...facts: unknown[]) => broken(tell(me, ...facts))
  // Buffers some time after `log()`, as a transport that opens a socket does.
  const held: string[] = []
  const late: Transport = {
    flush: () => tell(me, 'late', ...held.splice(0)),
    log: async (_level, message, meta, details) => {
      details?.time.setTime(0)
      const text = JSON.stringify([message, meta?.request, meta?.context])
      await Bun.sleep(15)
      return broken(held.push(text))
    }
  }
  const adapters = config.adapters.map(({ minLevel, name, timeout }, nth) => {
    const path = `${key}/${nth}`
    const url = `${vendor}/${path}`
    return adapterOf(name, {
      ...queue,
      apiKey: name === 'datadog' ? path : 'k',
      baseUrl: url,
      dataset: 'd',
      dsn: `${url.replace('//', '//k@')}/1`,
      endpoint: url,
      host: url,
      minLevel,
      onDropped: ({ count, reason }: Json) => hook('drop', nth, count, reason),
      onError: (error: unknown) => hook('error', 'vendor', String(error)),
      sourceToken: 'k',
      timeout,
      url
    })
  })
  const options: Options = {
    config: {
      autoRedact: true,
      consoleFormat: 'json',
      fileFormat: 'json',
      flushTimeoutMs: 1000,
      logFilePath: `${dir}/app.log`,
      logFilter: filter,
      logRotation: rotate,
      onError: ({ error, sink }) => hook('error', sink, String(error)),
      requestId: true,
      sampling: sample ? sampling : undefined,
      showStartupMessage: false,
      transports: [late, ...adapters],
      useAsyncLocalStorage: true
    }
  }
  const inner = mount(new Elysia({ aot }).use(logixlysia(options)))
  const plugin = logixlysia(options)
  const app = mount(new Elysia({ aot }).use(plugin), inner)
  for (const { boom, id } of ops.filter(({ ws }) => ws)) {
    const route = `/ws/${key.replace('/', 'l')}i${id}e`
    const message = (socket: Json): unknown =>
      boom ? socket.send('pong').boom() : socket.send('pong')
    const hooks = { close: () => 0, message, open: () => 0 }
    app.ws(route, plugin.wrapWs(route, hooks))
  }
  app.listen({ hostname: '127.0.0.1', port: 0 })
  return { app, options }
}
const booted = (tenants as Json[]).map(boot)
const { symbols } = dlopen('libc.so.6', {
  setrlimit: { args: ['i32', 'ptr'], returns: 'i32' }
})
let skew = 0
const RealDate = Date
const now = (): number => RealDate.now() + skew
globalThis.Date = new Proxy(RealDate, {
  construct: (_, [at = now()]) => new RealDate(at),
  get: (real, key) => (key === 'now' ? now : Reflect.get(real, key))
})
const obey = async ({ fault, id, t, timeoutMs, who }: Json): Promise<void> => {
  if (t === 'fault') {
    skew = fault.t === 'clock' ? fault.ms : skew
    // What `ulimit -f` does: a write stops short, and the next one fails.
    const most = BigInt(fault.t === 'disk' ? fault.bytes : 2 ** 40)
    symbols.setrlimit(1, new BigUint64Array([most, 2n ** 64n - 1n]))
  } else if (t === 'exit') {
    process.exit(0)
  } else {
    const how = { close: t === 'close', timeoutMs }
    await flushLogixlysia(booted[who]?.options as Options, how)
  }
  tell(-1, 'done', id)
}
if (death === 'SIGTERM') {
  process.once('SIGTERM', async () => {
    const stops = booted.map(({ app }) => app.stop())
    // An open stream keeps `stop()` waiting for as long as its client stays.
    await Promise.race([Promise.all(stops), Bun.sleep(300)])
    tell(-1, 'flushing')
    const how = { close: true, timeoutMs: 500 }
    await Promise.all(
      booted.map(({ options }) => flushLogixlysia(options, how))
    )
    tell(-1, 'flushed')
    process.exit(0)
  })
}
/**
 * One turn of this process, by the same way as the lines and the entries: a
 * request to it, and one from it to the vendors. A stall holds up both alike.
 */
const bell = Bun.serve({
  fetch: async () => {
    await Promise.all([Bun.sleep(2), realFetch(vendor)])
    return new Response()
  },
  hostname: '127.0.0.1',
  port: 0
})
bell.unref()
tell(-1, 'bell', bell.port)
booted.map(({ app }, me) => tell(me, 'up', app.server?.port))
for await (const order of orders) {
  obey(JSON.parse(order))
}
// The end of the orders: now only the event loop ends this process.
bell.stop(true)
booted.map(({ app }) => app.server?.stop(true))
