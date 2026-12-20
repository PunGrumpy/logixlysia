import { parseArgs } from 'node:util'
import { install, print } from './sim'

const { values } = parseArgs({
  options: {
    seed: { multiple: true, type: 'string' },
    seeds: { default: '200', type: 'string' },
    start: { default: '1', type: 'string' }
  }
})
const named = values.seed?.map(Number) ?? []
const verbose = named.length === 1
const isCount = (value: number): boolean =>
  Number.isSafeInteger(value) && value > 0
const first = Number(values.start)
const count = Number(values.seeds)
if (![first, count, ...named].every(isCount)) {
  print(
    'usage: bun scripts/chaos/run.ts [--seeds <n>] [--start <n>] [--seed <n>]...'
  )
  process.exit(2)
}

const clock = process.hrtime.bigint.bind(process.hrtime)
const startedAt = clock()
for (const name of Object.keys(process.env)) {
  if (
    /^(?:AXIOM|BETTER|CLICKHOUSE|DD_|FORCE_|HYPERDX|LOGIXLYSIA|LOKI|NO_COLOR|OTEL|POSTHOG|SENTRY|VERCEL)/u.test(
      name
    )
  ) {
    Reflect.deleteProperty(process.env, name)
  }
}
await install()
const { play, warmUp } = await import('./world')
const { inOrder } = await import('./sim')
await warmUp()

let failed = 0
let played = 0
let stuck = false
const seeds =
  named.length > 0
    ? named
    : Array.from({ length: count }, (_, index) => first + index)
await inOrder(seeds, async seed => {
  if (stuck) {
    return
  }
  const outcome = await play(seed)
  played += 1
  const { failures, notes } = outcome
  stuck ||= outcome.stuck
  failed += failures.length > 0 ? 1 : 0
  for (const { detail, invariant } of failures) {
    print(
      `FAIL seed=${seed} invariant=${invariant} ${detail.replaceAll(/\s+/gu, ' ')}`
    )
  }
  if (stuck) {
    print(`STOPPED seed=${seed} left work running, so no later seed was run`)
  }
  if (verbose) {
    print(notes.join('\n'))
  }
})

const seconds = Number(clock() - startedAt) / 1e9
print(`SUMMARY seeds=${played} failed=${failed} seconds=${seconds.toFixed(1)}`)
// Listeners src left behind would report for a process that is done.
process.removeAllListeners('exit')
process.exit(failed > 0 ? 1 : 0)
