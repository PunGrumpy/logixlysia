import { parseArgs } from 'node:util'
import { planFor } from './plan'
import type { Op, Plan } from './plan'

/** What adapters read by themselves. */
const VENDOR_VARIABLES =
  /^(?:AXIOM|BETTER|CLICKHOUSE|DD_|FORCE_|HYPERDX|LOGIXLYSIA|LOKI|NO_COLOR|OTEL|POSTHOG|SENTRY|VERCEL)/u
/** A play takes milliseconds, so a worker silent for this long hangs. */
const HUNG_MS = 120_000

const print = console.log.bind(console)
const usage = (): never => {
  print(
    'usage: bun scripts/gauntlet/run.ts --seeds <n> [--start <first>] [--workers <w>] | --seed <n>'
  )
  process.exit(2)
}
const parse = () => {
  try {
    return parseArgs({
      options: {
        broken: { type: 'boolean' },
        seed: { type: 'string' },
        seeds: { type: 'string' },
        start: { default: '1', type: 'string' },
        worker: { type: 'string' },
        workers: { default: '2', type: 'string' }
      }
    }).values
  } catch {
    return usage()
  }
}
const values = parse()
/** How a child process is started, with what it has to know. */
const self = [process.execPath, import.meta.path]
const count = (text: string | undefined): number => {
  const value = Number(text)
  return Number.isSafeInteger(value) && value > 0 ? value : usage()
}

interface Failure {
  detail: string
  invariant: string
}
const lineFor = (seed: number, { detail, invariant }: Failure): string =>
  `FAIL seed=${seed} invariant=${invariant} ${detail}`
const clock = process.hrtime.bigint.bind(process.hrtime)
const startedAt = clock()
const summary = (seeds: number, failed: number): never => {
  const seconds = (Number(clock() - startedAt) / 1e9).toFixed(1)
  print(`SUMMARY seeds=${seeds} failed=${failed} seconds=${seconds}`)
  process.exit(failed > 0 ? 1 : 0)
}

const loadPlayer = async () => {
  for (const name of Object.keys(process.env)) {
    if (VENDOR_VARIABLES.test(name)) {
      Reflect.deleteProperty(process.env, name)
    }
  }
  const { installClock } = await import('./sim')
  const { installDisk } = await import('./disk')
  installClock()
  installDisk()
  const { install, playPlan } = await import('./world')
  install()
  return playPlan
}

/** Every plan that is this one without some operations, or without one step. */
const smallerThan = (plan: Plan): Plan[] => {
  const { ops } = plan
  const plans: Plan[] = []
  for (
    let size = Math.ceil(ops.length / 2);
    size >= 1;
    size = size === 1 ? 0 : Math.ceil(size / 2)
  ) {
    for (let at = 0; at < ops.length; at += size) {
      plans.push({ ...plan, ops: ops.toSpliced(at, size) })
    }
  }
  for (const [index, op] of ops.entries()) {
    const steps = 'steps' in op ? op.steps : []
    for (const at of steps.keys()) {
      const thinner = { ...op, steps: steps.toSpliced(at, 1) } as Op
      plans.push({ ...plan, ops: ops.with(index, thinner) })
    }
  }
  return plans
}

/**
 * The place of the first plan that breaks `invariant`, or -1. In a process of
 * its own, because a play that fails can leave work behind.
 */
const firstBroken = async (
  plans: Plan[],
  invariant: string
): Promise<number> => {
  const child = Bun.spawn([...self, '--broken'], {
    stderr: 'ignore',
    stdin: new Blob([JSON.stringify({ invariant, plans })]),
    stdout: 'pipe'
  })
  return Number(await new Response(child.stdout).text())
}

const findBroken = async (): Promise<never> => {
  const { invariant, plans } = (await Bun.stdin.json()) as {
    invariant: string
    plans: Plan[]
  }
  const play = await loadPlayer()
  const playFrom = async (index: number): Promise<number> => {
    const plan = plans[index]
    if (!plan) {
      return -1
    }
    const failures = await play(plan)
    return failures.some(failure => failure.invariant === invariant)
      ? index
      : playFrom(index + 1)
  }
  print(await playFrom(0))
  return process.exit(0)
}

/** Takes things out of a plan for as long as it still breaks `invariant`. */
const shrink = async (plan: Plan, invariant: string): Promise<Plan> => {
  const plans = smallerThan(plan)
  const smaller = plans[await firstBroken(plans, invariant)]
  return smaller ? shrink(smaller, invariant) : plan
}

const show = (title: string, { apps, ops, vendors, ...rest }: Plan): void => {
  print(`${title} ${JSON.stringify(rest)}`)
  for (const [index, app] of apps.entries()) {
    print(`  app ${index} ${JSON.stringify(app)}`)
  }
  for (const [index, vendor] of vendors.entries()) {
    print(`  vendor ${index} ${JSON.stringify(vendor)}`)
  }
  for (const [index, { app, lane, op, ...details }] of ops.entries()) {
    print(
      `  op ${index} lane ${lane} app ${app}: ${op} ${JSON.stringify(details)}`
    )
  }
}

const replay = async (seed: number): Promise<never> => {
  const play = await loadPlayer()
  const plan = planFor(seed)
  show('PLAN', plan)
  const failures = await play(plan)
  for (const failure of failures) {
    print(lineFor(seed, failure))
  }
  const [first] = failures
  if (first) {
    show('SHRUNK', await shrink(plan, first.invariant))
  }
  return summary(1, first ? 1 : 0)
}

/** Plays every `step`th seed, up to one that fails, and tells the parent. */
const work = async (first: number, last: number, step: number) => {
  const play = await loadPlayer()
  const playFrom = async (seed: number): Promise<void> => {
    if (seed <= last) {
      const failures = await play(planFor(seed))
      print(JSON.stringify({ failures, seed }))
      if (failures.length === 0) {
        await playFrom(seed + step)
      }
    }
  }
  await playFrom(first)
  process.exit(0)
}

interface Tally {
  failed: number
  ran: number
}

/** One worker's share of the seeds; after a failure a new worker goes on. */
const supervise = async (
  tally: Tally,
  first: number,
  last: number,
  step: number
): Promise<void> => {
  if (first > last) {
    return
  }
  let next = first
  const child = Bun.spawn([...self, '--worker', `${first}:${last}:${step}`], {
    stderr: 'pipe',
    stdout: 'pipe'
  })
  const errors = new Response(child.stderr).text()
  let timer: ReturnType<typeof setTimeout> | undefined
  const watch = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => child.kill('SIGKILL'), HUNG_MS)
  }
  const note = (seed: number, failures: Failure[]): void => {
    tally.ran += 1
    tally.failed += failures.length > 0 ? 1 : 0
    for (const failure of failures) {
      print(lineFor(seed, failure))
    }
    next = seed + step
  }
  watch()
  let rest = ''
  const decoder = new TextDecoder()
  for await (const chunk of child.stdout) {
    watch()
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      const { failures, seed } = JSON.parse(line) as {
        failures: Failure[]
        seed: number
      }
      note(seed, failures)
    }
  }
  clearTimeout(timer)
  const code = await child.exited
  // A worker that never got to its seed would be started again for ever.
  if (code !== 0 || next === first) {
    const stderr = await errors
    const text = stderr.replaceAll(/\s+/gu, ' ').slice(-600)
    note(next, [
      { detail: `the process ended with ${code}: ${text}`, invariant: 'crash' }
    ])
  }
  await supervise(tally, next, last, step)
}

if (values.broken) {
  await findBroken()
} else if (values.worker) {
  const [first = 1, last = 0, step = 1] = values.worker.split(':').map(Number)
  await work(first, last, step)
} else if (values.seed) {
  await replay(count(values.seed))
} else {
  const first = count(values.start)
  const last = first + count(values.seeds) - 1
  const workers = count(values.workers)
  const tally = { failed: 0, ran: 0 }
  await Promise.all(
    Array.from({ length: workers }, (_, index) =>
      supervise(tally, first + index, last, workers)
    )
  )
  summary(tally.ran, tally.failed)
}
