import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { isElysia2 } from '../_helpers/elysia'

const packageRoot = path.join(import.meta.dir, '..', '..')
const SWARM_TIMEOUT_MS = 120_000

// In a child process, because the harness replaces `fetch` and the console.
// Replay a failure with `--seed <n>`, for example `bun run swarm --seed 7`.
const runSeeds = async (script: string, seeds: number) => {
  const child = Bun.spawn(
    [process.execPath, `scripts/${script}`, '--seeds', `${seeds}`],
    {
      cwd: packageRoot,
      stderr: 'ignore',
      stdout: 'pipe',
      timeout: SWARM_TIMEOUT_MS
    }
  )
  const output = await new Response(child.stdout).text()
  return {
    exitCode: await child.exited,
    failures: output.split('\n').filter(line => line.startsWith('FAIL'))
  }
}

// The harness drives Elysia 1.x only.
describe.skipIf(isElysia2)('the swarm', () => {
  test.each([
    ['swarm/run.ts', 100],
    ['swarm/stop.ts', 8],
    ['swarm/hostile.ts', 6],
    // It fills a disk with `setrlimit` and reads `/proc`.
    ...(process.platform === 'linux' ? [['lives/run.ts', 32] as const] : [])
  ] as const)(
    '%s passes its first %d seeds',
    async (script, seeds) => {
      expect(await runSeeds(script, seeds)).toEqual({
        exitCode: 0,
        failures: []
      })
    },
    SWARM_TIMEOUT_MS
  )
})
