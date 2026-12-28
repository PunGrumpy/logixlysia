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
  mostEntries: number
  plan: Plan
  /** Entries of requests that were refused for good. */
  refused: number
  stored: string[]
}
export const runs = new Map<number, Run>()
export const runOf = (text: string): Run | undefined =>
  runs.get(Number(/(?<=q)\d+(?=r\d)/u.exec(text)?.[0]))
export const reqOf = (run: Run | undefined, id: number): Req | undefined =>
  run?.plan.ops.find((op): op is Req => op.t === 'req' && op.id === id)

// The vendor: one server for every adapter. The plan scripts its answers, and
// it stores exactly what it says it stored.
const vendor = Bun.serve({
  fetch: async request => {
    const sent = await request.bytes()
    const zipped = request.headers.get('content-encoding') === 'gzip'
    const body = new TextDecoder().decode(zipped ? gunzipSync(sent) : sent)
    const run = runOf(body)
    if (!run) {
      return new Response('', { status: 400 })
    }
    const { adapter, replies } = run.plan.config
    const entries = (ADAPTERS[adapter]?.[1](body) ?? []).map(canon)
    run.mostEntries = Math.max(run.mostEntries, entries.length)
    const reply = replies[run.calls % replies.length]
    run.calls += 1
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
  port: 0
})
const url = `http://127.0.0.1:${vendor.port}`
// Datadog's host cannot be configured, and nothing may leave this machine.
const realFetch = globalThis.fetch
globalThis.fetch = ((input: string, init?: RequestInit) =>
  realFetch(url + new URL(input).pathname, init)) as typeof fetch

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
