import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { isElysia2 } from '../_helpers/elysia'

const packageRoot = path.join(import.meta.dir, '..', '..')
const SWARM_TIMEOUT_MS = 120_000

// In a child process, because the harness replaces the clock, the timers and
// `fetch`. Replay a failure with `bun run chaos --seed <n>`.
const runSwarm = async (...args: string[]) => {
  const child = Bun.spawn([process.execPath, 'scripts/chaos/run.ts', ...args], {
    cwd: packageRoot,
    stderr: 'ignore',
    stdout: 'pipe',
    timeout: SWARM_TIMEOUT_MS
  })
  const output = await new Response(child.stdout).text()
  return {
    exitCode: await child.exited,
    failures: output.split('\n').filter(line => line.startsWith('FAIL'))
  }
}

// The harness drives Elysia 1.x only.
describe.skipIf(isElysia2)('the chaos swarm', () => {
  test(
    'passes its first 60 seeds',
    async () => {
      expect(await runSwarm('--seeds', '60')).toEqual({
        exitCode: 0,
        failures: []
      })
    },
    SWARM_TIMEOUT_MS
  )
})
