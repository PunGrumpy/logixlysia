import { gunzipSync } from 'bun'
import { createHttpTransport } from '../../src/adapters/shared'
import type { BatchTransportOptions } from '../../src/adapters/shared'
import { createAxiomTransport } from '../../src/axiom'
import { createClickHouseTransport } from '../../src/clickhouse'
import { createDatadogTransport } from '../../src/datadog'
import type { Transport } from '../../src/interfaces'
import { createLokiTransport } from '../../src/loki'
import { createOtlpTransport } from '../../src/otlp'
import { createSentryTransport } from '../../src/sentry'
import type { Plan, Req } from './model'

/** Every planted secret holds this, so one search finds any leak. */
export const SECRET = 'Zk7hunterQx'
export type Json = ReturnType<typeof JSON.parse>
export const canon = (value: unknown): string =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted())
      : v
  )
/** A record without the planted value, whose `Error` each sink writes its way. */
export const bare = ({ context, ...rest }: Json): string =>
  canon({ ...rest, context: { ...context, x: 0 } })
/** Which line an entry is, in any format: by its message, context or path. */
export const keyOf = (text: string): string =>
  /(?:aft|msg)-q\d+r\d+h\d+z/u.exec(text)?.[0] ??
  /q\d+r\d+h\d+[zf]/u.exec(text)?.[0] ??
  /q\d+r\d+p/u.exec(text)?.[0] ??
  text.slice(0, 80)
export interface Run {
  /** What a handler left to do once its response is gone. */
  after: Map<string, () => void>
  calls: number
  console: { json: Json; key: string; seen?: boolean; text: string }[]
  /** Settles when a request comes more often than `retries` allows. */
  endless: PromiseWithResolvers<void>
  mostEntries: number
  plan: Plan
  /** Entries of requests that were refused for good. */
  refused: number
  stored: string[]
  /** How often each body came. */
  tries: Map<string, number>
  /** Requests that ran out of time: the logger cannot know what became of them. */
  unread: number
}
export const runs = new Map<number, Run>()
export const runOf = (text: string): Run | undefined =>
  runs.get(Number(/(?<=q)\d+(?=r\d)/u.exec(text)?.[0]))
export const reqOf = (run: Run | undefined, id: number): Req | undefined =>
  run?.plan.ops.find((op): op is Req => op.t === 'req' && op.id === id)

/** How long a request may take. Only a vendor told to hang needs that long. */
export const timeoutOf = ({ replies }: Plan['config']): number =>
  replies.includes('hang') ? 20 : 5000
const textOf = (sent: Uint8Array<ArrayBuffer>, zipped: boolean): string =>
  new TextDecoder().decode(zipped ? gunzipSync(sent) : sent)

// The vendor: one server for every adapter. The plan scripts its answers, and
// it stores exactly what it says it stored.
const vendor = Bun.serve({
  fetch: async request => {
    const sent = await request.bytes()
    const zipped = request.headers.get('content-encoding') === 'gzip'
    const body = textOf(sent, zipped)
    const run = runOf(body)
    if (!run) {
      return new Response('', { status: 400 })
    }
    const { adapter, replies } = run.plan.config
    const entries = (ADAPTERS[adapter]?.[1](body) ?? []).map(canon)
    run.mostEntries = Math.max(run.mostEntries, entries.length)
    const reply = replies[run.calls % replies.length]
    run.calls += 1
    const tries = (run.tries.get(body) ?? 0) + 1
    run.tries.set(body, tries)
    if (tries > run.plan.config.retries + 1) {
      run.endless.resolve()
    }
    // A date a few milliseconds away. A zero waits for the backoff, and a flush
    // of many batches would outlast the two seconds it gets here.
    const soon = new Date(Date.now() + 10).toISOString()
    if (reply === 'retry' || reply === 'hold') {
      const headers = { 'retry-after': reply === 'hold' ? '1' : soon }
      const status = run.calls % 2 === 0 ? 429 : 503
      return new Response('', { headers, status })
    }
    if (reply === 'big' && entries.length > 1) {
      return new Response('', { status: 413 })
    }
    if (reply === 'bad' || reply === 'err') {
      const final = reply === 'bad' || adapter === 'otlp'
      run.refused += final ? entries.length : 0
      const headers = { location: '/moved', 'retry-after': soon }
      // A redirect is refused like a 400, and never followed.
      const refusal = run.calls % 2 === 0 ? 307 : 400
      return new Response('', {
        headers,
        status: reply === 'bad' ? refusal : 500
      })
    }
    const lost = reply === 'part' ? 1 : 0
    run.stored.push(...entries.slice(lost))
    if (reply === 'hang') {
      await Bun.sleep(60)
    }
    const partialSuccess = { rejectedLogRecords: lost }
    return Response.json({ failed: lost, partialSuccess, rejected: lost })
  },
  hostname: '127.0.0.1',
  // It never hangs up first. A stall would make that a failed request.
  idleTimeout: 0,
  port: 0
})
// So that the process has nothing left to wait for once every flush hangs.
vendor.unref()
const url = `http://127.0.0.1:${vendor.port}`
// Datadog's host cannot be configured, and nothing may leave this machine.
const realFetch = globalThis.fetch
/** When each request that still has no answer was sent. */
const unanswered = new Set<{ began: number }>()
/** Whether a request waits for its answer, which the vendor gives at once. */
export const isVendorLate = (): boolean =>
  [...unanswered].some(({ began }) => performance.now() - began > 100)
globalThis.fetch = (async (input: string, init: RequestInit) => {
  const request = { began: performance.now() }
  unanswered.add(request)
  try {
    return await realFetch(url + new URL(input).pathname, init)
  } catch (error) {
    if ((error as Error).name === 'TimeoutError') {
      const sent = await new Response(init.body).bytes()
      const zipped = new Headers(init.headers).has('content-encoding')
      const run = runOf(textOf(sent, zipped))
      const took = performance.now() - request.began
      // One that gives up far too early has read its timeout wrong. By a little
      // it only seems to, when this process was paused after the timeout began.
      if (run && took > timeoutOf(run.plan.config) / 2) {
        run.unread += 1
      }
    }
    throw error
  } finally {
    unanswered.delete(request)
  }
}) as typeof fetch
/** One trip to the vendor and back, which a stall holds up like any other. */
export const roundTrip = async (): Promise<void> => {
  const answer = await realFetch(url, { body: '-', method: 'POST' })
  await answer.text()
}

export type Adapter = [
  create: (options: BatchTransportOptions) => Transport,
  entries: (body: string) => unknown[]
]
export const ADAPTERS: Record<string, Adapter> = {
  axiom: [
    o =>
      createAxiomTransport({ ...o, apiKey: 'k', baseUrl: url, dataset: 'd' }),
    JSON.parse
  ],
  clickhouse: [
    o => createClickHouseTransport({ ...o, url }),
    body => body.split('\n').map(row => JSON.parse(row))
  ],
  datadog: [o => createDatadogTransport({ ...o, apiKey: 'k' }), JSON.parse],
  http: [
    options =>
      createHttpTransport({
        body: JSON.stringify,
        headers: {},
        name: 'http',
        options,
        rejected: answer => ({ count: (answer as Json).rejected }),
        url
      }),
    body =>
      JSON.parse(body).map(({ meta, ...rest }: Json) => ({ ...meta, ...rest }))
  ],
  loki: [
    o => createLokiTransport({ ...o, url }),
    body => JSON.parse(body).streams.flatMap((s: Json) => s.values)
  ],
  otlp: [
    o => createOtlpTransport({ ...o, compression: 'gzip', endpoint: url }),
    body => JSON.parse(body).resourceLogs[0].scopeLogs[0].logRecords
  ],
  sentry: [
    o => createSentryTransport({ ...o, dsn: `${url.replace('//', '//k@')}/1` }),
    body => JSON.parse(body.split('\n')[2] ?? '').items
  ]
}

// The console is the reference sink: the model checks it line by line, and
// every other sink must hold the same lines.
for (const method of ['debug', 'error', 'info', 'log', 'warn'] as const) {
  console[method] = (...args: unknown[]) => {
    const text = String(args[0])
    if (text.startsWith('{')) {
      runOf(text)?.console.push({
        json: JSON.parse(text),
        key: keyOf(text),
        text
      })
    }
  }
}
