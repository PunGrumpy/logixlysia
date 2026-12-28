import { parseArgs } from 'node:util'
import { generate } from './model'
import type { Plan } from './model'
import { ADAPTERS } from './sinks'
import { execute } from './world'
import type { Failure } from './world'

const { values } = parseArgs({
  options: {
    seed: { type: 'string' },
    seeds: { default: '100', type: 'string' },
    start: { default: '1', type: 'string' }
  }
})
const print = (text: string): boolean => process.stdout.write(`${text}\n`)
const single = values.seed !== undefined
const first = Number(values.seed ?? values.start)
const count = single ? 1 : Number(values.seeds)
if (![first, count].every(n => Number.isSafeInteger(n) && n >= 0)) {
  print(
    'usage: bun scripts/swarm/run.ts [--seeds <n>] [--start <n>] [--seed <n>]'
  )
  process.exit(2)
}

const attempt = async (
  plan: Plan,
  notes: string[] = []
): Promise<Failure[]> => {
  try {
    return await execute(plan, notes)
  } catch (error) {
    return [{ detail: String((error as Error).stack), invariant: 'crash' }]
  }
}

/** Deletes operations, one at a time, while the same invariant still fails. */
const shrink = async (plan: Plan, invariant?: string): Promise<Plan> => {
  let best = plan
  for await (const victim of plan.ops.slice(0, -1).toReversed()) {
    const ops = best.ops.filter(op => op !== victim)
    const failures = await attempt({ ...plan, ops })
    best = failures.some(f => f.invariant === invariant)
      ? { ...plan, ops }
      : best
  }
  return best.ops.length < plan.ops.length ? shrink(best, invariant) : best
}

// A run that stops before its last line has not passed.
process.exitCode = 1
let failed = 0
const judge = async (seed: number): Promise<void> => {
  const plan = generate(seed, Object.keys(ADAPTERS))
  const notes: string[] = []
  const failures = await attempt(plan, notes)
  failed += failures.length > 0 ? 1 : 0
  for (const { detail, invariant } of failures) {
    const line = detail.replaceAll(/\s+/gu, ' ')
    print(`FAIL seed=${seed} invariant=${invariant} ${line}`)
  }
  if (single) {
    const { ops } = await shrink(plan, failures[0]?.invariant)
    const what = `${failures.length > 0 ? 'shortest failing' : 'passing'} list`
    print(
      [...notes, `${what}, ${ops.length} of ${plan.ops.length}:`].join('\n')
    )
    print(ops.map(op => `  ${JSON.stringify(op)}`).join('\n'))
  }
}

/** Seeds spend their time waiting, so a few run side by side. */
const seeds = Array.from({ length: count }, (_, i) => first + i).values()
const lane = async (): Promise<void> => {
  for await (const seed of seeds) {
    await judge(seed)
  }
}
// Not awaited here: while a module waits, Bun never says that it is idle, and
// that is what tells a hung flush.
const main = async (): Promise<void> => {
  const started = performance.now()
  await Promise.all(Array.from({ length: 6 }, lane))
  const seconds = ((performance.now() - started) / 1000).toFixed(1)
  print(`SUMMARY seeds=${count} failed=${failed} seconds=${seconds}`)
  process.exit(failed > 0 ? 1 : 0)
}
main()
