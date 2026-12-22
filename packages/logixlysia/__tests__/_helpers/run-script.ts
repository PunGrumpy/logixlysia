import { CHILD_PROCESS_TIMEOUT_MS } from './child-process'

const STARTED = 'started\n'
const ELAPSED = /run-script elapsed (?<ms>[\d.]+)\n/u
// Synchronous writes, so the markers leave no handle open in the child. One
// line in a block, so the script keeps its line numbers and its names.
const PREFIX = `{ ${[
  "const { writeSync } = process.getBuiltinModule('node:fs')",
  `writeSync(1, ${JSON.stringify(STARTED)})`,
  'const startedAt = performance.now()',
  "process.on('exit', () => writeSync(1, 'run-script elapsed ' + (performance.now() - startedAt) + '\\n'))"
].join('; ')} }`

interface ScriptResult {
  /** From the script's first statement to the process's exit. */
  elapsedMs: number
  exitCode: number
  stderr: string
  stdout: string
}

/**
 * Runs `script` in a `bun` child without blocking the test runner, so
 * concurrent tests overlap. The child times itself: on a busy machine the
 * parent reads its output late, which would move both ends of the clock.
 * A child killed before its `exit` event is timed by the parent instead.
 */
export const runScript = async (
  script: string,
  options: { cwd: string; env?: Record<string, string>; timeout?: number }
): Promise<ScriptResult> => {
  const proc = Bun.spawn([process.execPath, '-e', `${PREFIX}\n${script}`], {
    timeout: CHILD_PROCESS_TIMEOUT_MS,
    ...options,
    stderr: 'pipe',
    stdout: 'pipe'
  })

  let startedAt = 0
  const readStdout = async (): Promise<string> => {
    const decoder = new TextDecoder()
    let text = ''
    for await (const chunk of proc.stdout) {
      startedAt ||= performance.now()
      text += decoder.decode(chunk, { stream: true })
    }
    return text
  }

  const [endedAt, stdout, stderr] = await Promise.all([
    proc.exited.then(() => performance.now()),
    readStdout(),
    new Response(proc.stderr).text()
  ])
  if (!stdout.startsWith(STARTED)) {
    throw new Error(`the script did not start: ${stderr}`)
  }

  const reported = ELAPSED.exec(stdout)?.groups?.ms
  return {
    elapsedMs: reported === undefined ? endedAt - startedAt : Number(reported),
    exitCode: await proc.exited,
    stderr,
    stdout: stdout.slice(STARTED.length).replace(ELAPSED, '')
  }
}
