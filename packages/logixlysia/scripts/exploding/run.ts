// Measures 200 failing requests at once with every sink on, next to the same
// app without the plugin: `bun scripts/exploding/run.ts [--runs 7]`.
// `--package <dir>` adds a copy of the package, to compare a change with it.
// `--profile <dir>` writes one CPU profile there instead of measuring.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { CONCURRENCY, inOrder, KINDS, times } from './plan'
import type { ClientReport, ServerReport } from './plan'

const { values } = parseArgs({
  options: {
    package: { default: [], multiple: true, type: 'string' },
    profile: { type: 'string' },
    rounds: { default: '100', type: 'string' },
    runs: { default: '7', type: 'string' },
    warmup: { default: '50', type: 'string' }
  }
})
const [rounds = 0, runs = 0, warmup = 0] = [
  values.rounds,
  values.runs,
  values.warmup
].map(Number)
const here = import.meta.dir
const own = path.join(here, '..', '..')
const others = values.package.map(dir => path.resolve(dir))
const requests = rounds * CONCURRENCY
const allRequests = requests + warmup * CONCURRENCY

const print = (text: string): void => {
  process.stdout.write(`${text}\n`)
}

/** What the vendor got, read after the run so that it takes no CPU from it. */
let batches: ArrayBuffer[] = []
const vendor = Bun.serve({
  fetch: async request => {
    batches.push(await request.arrayBuffer())
    return new Response()
  },
  hostname: '127.0.0.1',
  port: 0
})

/** Starts a script whose messages are answers, asked for one at a time. */
const start = (file: string, args: string[], flags: string[] = []) => {
  let next = Promise.withResolvers<unknown>()
  const child = Bun.spawn(
    [process.execPath, ...flags, path.join(here, file), ...args],
    {
      env: { ...process.env, NODE_ENV: 'production' },
      ipc: message => next.resolve(message),
      onExit: (_child, code) =>
        next.reject(new Error(`${file} ended with ${code}`)),
      stderr: file === 'client.ts' ? 'inherit' : 'ignore',
      stdout: 'ignore'
    }
  )
  const answer = async <T>(): Promise<T> => {
    const message = await next.promise
    next = Promise.withResolvers()
    return message as T
  }
  return {
    answer,
    ask: <T>(message: string): Promise<T> => {
      child.send(message)
      return answer<T>()
    },
    stop: async () => {
      next.promise.catch(() => null)
      child.send('stop')
      await child.exited
    }
  }
}

/** Between two values it takes the point between them, as a median does. */
const quantile = (sorted: readonly number[], share: number): number => {
  const at = (sorted.length - 1) * share
  const below = sorted[Math.floor(at)] ?? 0
  const above = sorted[Math.ceil(at)] ?? 0
  return below + (above - below) * (at % 1)
}

const statusesOf = (texts: string[]): Record<string, number> => {
  const counts: Record<string, number> = {}
  for (const text of texts) {
    const { request, status } = JSON.parse(text)
    const [, kind] = new URL(request.url).pathname.split('/')
    const key = `${kind} ${status}`
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

/** Every request has one line in each sink, with the status its client got. */
const expected = (total: number): Record<string, number> =>
  Object.fromEntries(
    KINDS.map(({ name, status }) => [`${name} ${status}`, total / KINDS.length])
  )

const check = (what: string, got: unknown, wanted: unknown): void => {
  if (!Bun.deepEquals(got, wanted)) {
    throw new Error(
      `${what}: got ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`
    )
  }
}

let answered: ClientReport['bodies'] | undefined

const measure = async (side: string, flags?: string[]) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'logixlysia-exploding-'))
  const logFile = path.join(dir, 'app.log')
  batches = []
  const server = start(
    'server.ts',
    [side, own, logFile, String(vendor.url)],
    flags
  )
  await server.answer()
  const { port } = await server.ask<ServerReport>('report')
  const client = start('client.ts', [port, warmup, rounds].map(String))
  await client.answer()
  const before = await server.ask<ServerReport>('report')
  const seen = await client.ask<ClientReport>('measure')
  const after = await server.ask<ServerReport>('report')
  await client.stop()
  await server.stop()

  check('answers', seen.counts, expected(requests))
  // The app answers the same with the plugin and without.
  answered ??= seen.bodies
  check('bodies', seen.bodies, answered)
  check('sink errors', after.sinkErrors, [])
  if (side !== 'bare') {
    const text = await readFile(logFile, 'utf-8')
    const lines = text.trimEnd().split('\n')
    const entries = batches.flatMap(
      batch => JSON.parse(new TextDecoder().decode(batch)) as { meta: object }[]
    )
    const metas = entries.map(({ meta }) => JSON.stringify(meta))
    check('dropped', after.dropped, 0)
    check('console lines', after.consoleLines, allRequests)
    check('file lines', statusesOf(lines), expected(allRequests))
    check('vendor entries', statusesOf(metas), expected(allRequests))
  }
  await rm(dir, { force: true, recursive: true })

  const latencies = seen.latencies.toSorted((a, b) => a - b)
  const cpuMicros = after.cpuMicros - before.cpuMicros
  return {
    'client CPU %': (100 * seen.cpuMicros) / seen.wallMicros,
    'p50 ms': quantile(latencies, 0.5),
    'p99 ms': quantile(latencies, 0.99),
    'requests/s': requests / (seen.wallMicros / 1e6),
    'server CPU %': (100 * cpuMicros) / seen.wallMicros,
    'server CPU µs/request': cpuMicros / requests
  }
}
type Result = Awaited<ReturnType<typeof measure>>

if (values.profile) {
  await measure(others[0] ?? own, [
    '--cpu-prof',
    '--cpu-prof-interval=200',
    `--cpu-prof-dir=${path.resolve(values.profile)}`
  ])
  print(`profile written to ${values.profile}`)
  process.exit(0)
}

const sides = ['bare', own, ...others]
const results = new Map<string, Result[]>(sides.map(side => [side, []]))
await times(runs, async run => {
  // Each run starts with another side, so that none always follows the same.
  const order = sides.map((_, index) => sides[(index + run) % sides.length])
  await inOrder(order as string[], async side => {
    const result = await measure(side)
    results.get(side)?.push(result)
    print(
      `run ${run + 1} ${side === own ? 'plugin' : path.basename(side)}: ${Object.entries(
        result
      )
        .map(([name, value]) => `${name} ${value.toFixed(1)}`)
        .join(', ')}`
    )
  })
})

print(
  `\n${runs} runs of ${requests} requests after ${warmup * CONCURRENCY} to warm up, ${CONCURRENCY} at once: median (lowest to highest)`
)
for (const [side, list] of results) {
  print(`\n${side === own ? `plugin (${own})` : side}`)
  for (const name of Object.keys(list[0] ?? {}) as (keyof Result)[]) {
    const sorted = list.map(result => result[name]).toSorted((a, b) => a - b)
    const [lowest = 0] = sorted
    print(
      `  ${name.padEnd(22)} ${quantile(sorted, 0.5).toFixed(1)} (${lowest.toFixed(1)} to ${(sorted.at(-1) ?? 0).toFixed(1)})`
    )
  }
}
print(
  `\nEach run got ${requests} answers with the right status and body, and with the plugin one line for each of ${allRequests} requests on the console, in the file and at the vendor.`
)
process.exit(0)
