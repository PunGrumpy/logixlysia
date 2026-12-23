import { parseArgs } from 'node:util'
import { caseOf, crewOf } from './plan'
import type { Case } from './plan'
import { execute } from './world'

// Real processes behind real sockets, 32 seeds in each. Every seed has a log
// directory of its own, which two processes write to one after the other. Each
// process meets a full disk, a moved clock or a deleted directory, and then
// exits, is killed or is asked to stop. What a seed promises is read from its
// log files, its vendors and its clients.
const { values } = parseArgs({
  options: {
    seed: { type: 'string' },
    seeds: { default: '100', type: 'string' },
    start: { default: '0', type: 'string' }
  }
})
const print = (text: string): boolean => process.stdout.write(`${text}\n`)
const single = values.seed !== undefined
const first = Number(values.seed ?? values.start)
const count = single ? 1 : Number(values.seeds)
if (!(first >= 0 && count > 0)) {
  print(
    'usage: bun scripts/lives/run.ts [--seeds <n>] [--start <n>] [--seed <n>]'
  )
  process.exit(2)
}
const attempt = (cases: Case[]) =>
  execute(cases).catch(({ stack }) =>
    cases.map(() => [{ detail: JSON.stringify(stack), invariant: 'harness' }])
  )
/** Deletes one operation at a time while the same invariant still fails. */
const shrink = async (whole: Case, invariant: string): Promise<Case> => {
  let best = whole
  const phases = whole.lives.flatMap(life => life.phases)
  for await (const victim of phases.flatMap(({ ops }) => ops)) {
    const lives = structuredClone(best.lives)
    for (const phase of lives.flatMap(life => life.phases)) {
      phase.ops = phase.ops.filter(({ id }) => id !== victim.id)
    }
    const [failures] = await attempt([{ ...best, lives }])
    const fails = failures?.some(failure => failure.invariant === invariant)
    best = fails ? { ...best, lives } : best
  }
  return best
}
const started = performance.now()
let failed = 0
const seeds = Array.from({ length: count }, (_, nth) => first + nth)
const crews = Map.groupBy(seeds, crewOf).values()
const lane = async (): Promise<void> => {
  for await (const crew of crews) {
    const all = await attempt(crew.map(caseOf))
    failed += all.filter(failures => failures.length > 0).length
    for (const [nth, failures] of all.entries()) {
      for (const { detail, invariant } of failures) {
        print(`FAIL seed=${crew[nth]} invariant=${invariant} ${detail}`)
      }
    }
    if (single) {
      const [invariant] = (all[0] ?? []).map(failure => failure.invariant)
      const whole = caseOf(first)
      const { eras, lives } = invariant ? await shrink(whole, invariant) : whole
      print(invariant ? `shortest list that fails ${invariant}:` : 'passes:')
      for (const [nth, { config, phases }] of lives.entries()) {
        print(`process ${nth} ${JSON.stringify({ ...eras[nth], config })}`)
        for (const { ops, ...phase } of phases) {
          print(`  phase ${JSON.stringify(phase)}`)
          ops.map(op => print(`    ${JSON.stringify(op)}`))
        }
      }
    }
  }
}
await Promise.all(Array.from({ length: 5 }, lane))
const seconds = ((performance.now() - started) / 1000).toFixed(1)
print(`SUMMARY seeds=${count} failed=${failed} seconds=${seconds}`)
process.exit(failed > 0 ? 1 : 0)
