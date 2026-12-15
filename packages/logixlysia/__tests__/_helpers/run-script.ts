import { CHILD_PROCESS_TIMEOUT_MS } from './child-process'

const STARTED = 'started\n'

interface ScriptResult {
  /** From the script's first statement to the process's exit. */
  elapsedMs: number
  exitCode: number
  stderr: string
  stdout: string
}

/**
 * Runs `script` in a `bun` child without blocking the test runner, so
 * concurrent tests overlap. Process startup is left out of `elapsedMs`: it
 * grows with the load on the machine, not with what the script does.
 */
export const runScript = async (
  script: string,
  options: { cwd: string; env?: Record<string, string>; timeout?: number }
): Promise<ScriptResult> => {
  // A synchronous write, so the marker leaves no handle open in the child.
  const marked = `process.getBuiltinModule('node:fs').writeSync(1, ${JSON.stringify(STARTED)})\n${script}`
  const proc = Bun.spawn(['bun', '-e', marked], {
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

  return {
    elapsedMs: endedAt - startedAt,
    exitCode: await proc.exited,
    stderr,
    stdout: stdout.slice(STARTED.length)
  }
}
