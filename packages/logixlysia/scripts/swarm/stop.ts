import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import nodePath from 'node:path'
import { parseArgs } from 'node:util'

// A real server in a process of its own, killed with SIGTERM while its
// clients still wait and its transport still sends. It stops the way
// docs/adapters/overview#graceful-shutdown says to.
const { values } = parseArgs({
  options: {
    lanes: { default: '2', type: 'string' },
    seed: { type: 'string' },
    seeds: { default: '20', type: 'string' },
    start: { default: '1', type: 'string' }
  }
})
const first = Number(values.seed ?? values.start)
const count = values.seed === undefined ? Number(values.seeds) : 1
const lanes = Number(values.lanes)
if (![first, count, lanes].every(n => Number.isSafeInteger(n) && n > 0)) {
  process.stdout.write(
    'usage: bun scripts/swarm/stop.ts [--seeds <n>] [--start <n>] [--seed <n>] [--lanes <n>]\n'
  )
  process.exit(2)
}
const STOP_MS = 1500
/** The deadline, and the time a loaded machine takes to end a process. */
const EXIT_MS = STOP_MS + 5000
const START_MS = 10_000
const MOODS = ['ok', 'busy', 'down', 'hang'] as const
const home = mkdtempSync(nodePath.join(tmpdir(), 'logixlysia-stop-'))
const print = (text: string): boolean => process.stdout.write(`${text}\n`)

/** Each request logs its id, then its access line, which has no message. */
interface Entry {
  message: string
  meta?: Entry
  request: { url: string }
}
const keyOf = ({ message, meta, request }: Entry): string =>
  `${message}@${new URL((meta?.request ?? request).url).pathname.slice(1)}`
const repeats = (all: string[]): number => all.length - new Set(all).size

const stored = new Map<string, string[]>()
const calls = new Map<string, number>()
const vendor = Bun.serve({
  fetch: async request => {
    const [, seed = '', mood] = new URL(request.url).pathname.split('/')
    const entries = (await request.json()) as Entry[]
    const call = calls.get(seed) ?? 0
    calls.set(seed, call + 1)
    if (mood === 'down' || (mood === 'busy' && call % 2 === 0)) {
      const headers = { 'retry-after': '0' }
      return new Response('', { headers, status: 429 })
    }
    stored.get(seed)?.push(...entries.map(keyOf))
    await Bun.sleep(mood === 'hang' ? 60_000 : call % 7)
    return new Response('{}')
  },
  hostname: '127.0.0.1',
  idleTimeout: 0,
  port: 0
})

const linesIn = (file: string): string[] =>
  existsSync(file)
    ? readFileSync(file, 'utf-8')
        .split('\n')
        .slice(0, -1)
        .map(line => keyOf(JSON.parse(line)))
    : []

/** Every broken promise of one stopped process. */
const attempt = async (seed: number): Promise<string[]> => {
  const mood = MOODS[seed % MOODS.length] as string
  const file = `${home}/${seed}.log`
  const got: string[] = []
  stored.set(`${seed}`, got)
  const child = Bun.spawn(
    [process.execPath, `${import.meta.dir}/stop-app.ts`, file],
    {
      env: {
        ...process.env,
        STOP_MS: `${STOP_MS}`,
        VENDOR: `http://127.0.0.1:${vendor.port}/${seed}/${mood}`
      },
      stderr: 'pipe',
      stdout: 'pipe'
    }
  )
  const reader = child.stdout.getReader()
  const slowStart = setTimeout(() => child.kill('SIGKILL'), START_MS)
  const hello = await reader.read()
  clearTimeout(slowStart)
  const port = new TextDecoder().decode(hello.value).trim()
  if (port === '') {
    return [`${mood} the process never listened`]
  }
  const answered: string[] = []
  const visit = async (id: number): Promise<void> => {
    await Bun.sleep((id * seed) % 23)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/m${id}m`)
      await response.text()
      if (response.ok) {
        answered.push(`m${id}m@m${id}m`, `@m${id}m`)
      }
    } catch {
      // The server stopped listening first.
    }
  }
  const visits = Array.from({ length: 40 }, (_, id) => visit(id))
  await Bun.sleep(5 + ((seed * 7) % 31))
  const killedAt = performance.now()
  child.kill('SIGTERM')
  const timer = setTimeout(() => child.kill('SIGKILL'), EXIT_MS)
  const code = await child.exited
  clearTimeout(timer)
  const took = performance.now() - killedAt
  await Promise.all(visits)
  const said = await reader.read()
  const dropped = Number(new TextDecoder().decode(said.value).trim() || '0')
  const logged = linesIn(file)
  const missing = (from: string[]): string[] =>
    logged.filter(line => !from.includes(line))
  const facts: [boolean, string][] = [
    [code === 0, `exit code ${code} after ${took.toFixed(0)} ms`],
    [
      answered.every(line => logged.includes(line)),
      `file lacks an answered request, ${answered.length} answered, ${logged.length} logged`
    ],
    [repeats(logged) === 0, `file repeats ${repeats(logged)} lines`],
    [
      missing(got).length <= dropped,
      `vendor lacks ${missing(got).join(',')}, ${dropped} reported`
    ],
    // Every answer was read before the deadline, so nothing was sent twice.
    [repeats(got) === 0 || mood === 'hang', `vendor has ${repeats(got)} twice`],
    [(await new Response(child.stderr).text()) === '', 'the process complained']
  ]
  return facts.filter(([holds]) => !holds).map(([, fact]) => `${mood} ${fact}`)
}

const seeds = Array.from({ length: count }, (_, i) => first + i).values()
let failed = 0
const lane = async (): Promise<void> => {
  for await (const seed of seeds) {
    const failures = await attempt(seed)
    failed += failures.length > 0 ? 1 : 0
    for (const failure of failures) {
      print(`FAIL seed=${seed} invariant=stop ${failure}`)
    }
  }
}
const started = performance.now()
await Promise.all(Array.from({ length: lanes }, lane))
rmSync(home, { force: true, recursive: true })
const seconds = ((performance.now() - started) / 1000).toFixed(1)
print(`SUMMARY seeds=${count} failed=${failed} seconds=${seconds}`)
process.exit(failed > 0 ? 1 : 0)
