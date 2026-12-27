// The app under test, in a process of its own so that its CPU time is its own.
// argv: <package dir, or "bare"> <default package dir> <log file> <vendor url>
import path from 'node:path'
import { Elysia, t } from 'elysia'
import type { Options } from '../../src/interfaces'
import type { ServerReport } from './plan'

const [side = '', fallback = '', logFilePath = '', vendor = ''] =
  process.argv.slice(2)
const isBare = side === 'bare'
const source = path.join(isBare ? fallback : side, 'src')
const load = <T>(file: string): Promise<T> => import(path.join(source, file))

const { HttpError } = await load<typeof import('../../src/errors')>('errors.ts')
const { flushLogixlysia, logixlysia } =
  await load<typeof import('../../src/index')>('index.ts')
const { createHttpTransport } =
  await load<typeof import('../../src/http')>('http.ts')

let consoleLines = 0
let dropped = 0
const sinkErrors: string[] = []
const countLines = (method: 'error' | 'info' | 'warn'): void => {
  const write = console[method].bind(console)
  console[method] = (...line: unknown[]) => {
    consoleLines += 1
    write(...line)
  }
}
countLines('error')
countLines('info')
countLines('warn')

const options: Options = {
  config: {
    fileFormat: 'json',
    logFilePath,
    onError: ({ error, sink }) => sinkErrors.push(`${sink}: ${error}`),
    service: 'exploding',
    transports: [
      createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: { 'content-type': 'application/json' },
        name: 'Stub',
        options: {
          onDropped: ({ count }) => {
            dropped += count
          },
          onError: error => sinkErrors.push(`transport: ${error}`)
        },
        url: vendor
      })
    ]
  },
  preset: 'prod'
}

const findCard = (id: string): never => {
  throw new HttpError(402, `Card of order ${id} declined`, {
    code: 'PAYMENT_DECLINED',
    fix: 'Try a different card, or contact your bank.',
    internal: { chargeId: `ch_${id}`, gateway: { code: 'do_not_honor' } },
    link: 'https://docs.example.com/errors/payment-declined',
    why: 'The issuing bank rejected the charge.'
  })
}
const loadOrder = (id: string): never => {
  throw new Error(`Order ${id} could not be read: connection reset by the pool`)
}
const askRegions = (id: string): never => {
  const refused = (region: string): Error =>
    new Error(`Region ${region} refused order ${id}`, {
      cause: new Error(`connect ECONNREFUSED ${region}.internal:5432`)
    })
  throw new AggregateError(
    [refused('eu-west'), refused('us-east'), new TypeError('ap-south is off')],
    `No region took order ${id}`
  )
}

const app = new Elysia()
if (!isBare) {
  app.use(logixlysia(options))
}
app
  .get('/declined/:id', ({ params }) => findCard(params.id))
  .get('/crash/:id', ({ params }) => loadOrder(params.id))
  .get('/fanout/:id', ({ params }) => askRegions(params.id))
  .post('/signup/:id', () => 'signed up', {
    body: t.Object({
      age: t.Number({ minimum: 18 }),
      email: t.String({ format: 'email' }),
      password: t.String({ minLength: 12 })
    })
  })
  .listen({ hostname: '127.0.0.1', port: 0 })

// What was logged so far is on the disk and at the vendor when it answers, so
// the CPU time between two reports holds all the work of the requests between.
const report = async (): Promise<ServerReport> => {
  if (!isBare) {
    await flushLogixlysia(options)
  }
  const { system, user } = process.cpuUsage()
  return {
    consoleLines,
    cpuMicros: system + user,
    dropped,
    port: app.server?.port ?? 0,
    sinkErrors: sinkErrors.slice(0, 3)
  }
}

process.on('message', async message => {
  if (message === 'stop') {
    // Not a signal: `--cpu-prof` writes its file when the process ends itself.
    process.exit(0)
  }
  process.send?.(await report())
})
process.send?.('ready')
