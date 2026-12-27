// Installs the packed package in a clean container, serves a request, opens
// an event stream and stops the container with `docker stop`, as a platform
// does. Build the package first.
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const here = import.meta.dir
const packageRoot = path.join(here, '..', '..')
const repoRoot = path.join(packageRoot, '..', '..')
/** `docker stop` kills the process after this long. */
const STOP_GRACE_MS = 10_000

const readJson = async (file: string) =>
  JSON.parse(await readFile(file, 'utf-8')) as Record<string, unknown>

/** Runs a command and returns its output; throws on a failure or a timeout. */
const run = async (cmd: string[], timeoutMs: number, cwd = repoRoot) => {
  const proc = Bun.spawn(cmd, {
    cwd,
    stderr: 'pipe',
    stdout: 'pipe',
    timeout: timeoutMs
  })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text()
  ])
  await proc.exited
  if (proc.exitCode !== 0) {
    const ending = proc.signalCode
      ? `was killed by ${proc.signalCode} after ${timeoutMs} ms`
      : `exited with ${proc.exitCode}`
    throw new Error(`${cmd.join(' ')} ${ending}\n${stdout}${stderr}`)
  }
  return { stderr, stdout }
}

const rootManifest = await readJson(path.join(repoRoot, 'package.json'))
const bunVersion = /^bun@(?<version>.+)$/u.exec(
  String(rootManifest.packageManager)
)?.groups?.version
assert.ok(bunVersion, 'the root packageManager field names no Bun version')

const manifest = await readJson(path.join(packageRoot, 'package.json'))
const elysiaRange = (manifest.peerDependencies as Record<string, string>).elysia
const id = `logixlysia-container-smoke-${crypto.randomUUID().slice(0, 8)}`
const dir = await mkdtemp(path.join(tmpdir(), 'logixlysia-container-smoke-'))
/** Holds the event stream open until the container has stopped. */
const client = new AbortController()

const cleanUp = async () => {
  client.abort()
  // Either may not exist yet.
  await run(['docker', 'rm', '--force', id], 30_000).catch(() => null)
  await run(['docker', 'rmi', '--force', id], 30_000).catch(() => null)
  await rm(dir, { force: true, recursive: true })
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await cleanUp()
    process.exit(1)
  })
}

const containerLogs = async () => {
  try {
    return await run(['docker', 'logs', id], 30_000)
  } catch (error) {
    return { stderr: String(error), stdout: '' }
  }
}

/** Polls until the server answers; the container may still be starting. */
const waitForServer = async (
  url: string,
  deadline = Date.now() + 30_000
): Promise<{ body: string; status: number }> => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
    const body = await response.text()
    return { body, status: response.status }
  } catch {
    const { stdout: running } = await run(
      ['docker', 'inspect', '--format', '{{.State.Running}}', id],
      10_000
    )
    if (running.trim() !== 'true') {
      throw new Error('the container exited before it answered')
    }
    if (Date.now() >= deadline) {
      throw new Error(`the server did not answer ${url} within 30 s`)
    }
    await Bun.sleep(250)
    return waitForServer(url, deadline)
  }
}

let passed = false
try {
  const { stdout: packed } = await run(
    ['npm', 'pack', '--json', '--pack-destination', dir],
    60_000,
    packageRoot
  )
  const [{ filename }] = JSON.parse(packed) as [{ filename: string }]
  await rename(path.join(dir, filename), path.join(dir, 'logixlysia.tgz'))
  await writeFile(
    path.join(dir, 'package.json'),
    JSON.stringify({
      dependencies: { elysia: elysiaRange, logixlysia: './logixlysia.tgz' },
      name: 'container-smoke',
      private: true,
      type: 'module'
    })
  )
  await cp(path.join(here, 'app.mjs'), path.join(dir, 'app.mjs'))

  await run(
    [
      'docker',
      'build',
      '--build-arg',
      `BUN_TAG=${bunVersion}-slim`,
      '--file',
      path.join(here, 'Dockerfile'),
      '--tag',
      id,
      dir
    ],
    300_000
  )
  await run(
    ['docker', 'run', '--detach', '--name', id, '-p', '127.0.0.1::3000', id],
    30_000
  )
  const { stdout: address } = await run(
    ['docker', 'port', id, '3000/tcp'],
    10_000
  )
  const base = `http://${address.split('\n')[0]}`

  assert.deepEqual(await waitForServer(`${base}/plain`), {
    body: 'ok',
    status: 200
  })
  const opening = setTimeout(() => client.abort(), 5000)
  const events = await fetch(`${base}/events`, { signal: client.signal })
  assert.equal(events.status, 200)
  const stream = events.body?.getReader()
  assert.ok(stream, 'the event stream has no body')
  const first = await stream.read()
  assert.equal(first.done, false)
  clearTimeout(opening)
  stream.closed.catch(() => null)

  const stopStarted = performance.now()
  await run(['docker', 'stop', id], STOP_GRACE_MS + 20_000)
  const stopMs = Math.round(performance.now() - stopStarted)

  const { stdout: exitCode } = await run(
    ['docker', 'inspect', '--format', '{{.State.ExitCode}}', id],
    10_000
  )
  const logs = await containerLogs()
  const lines = logs.stdout.split('\n').filter(Boolean)
  assert.equal(exitCode.trim(), '0', 'the container did not exit with 0')
  assert.ok(stopMs < STOP_GRACE_MS, `stopping took ${stopMs} ms`)
  assert.ok(lines.length > 0, 'stdout has no log line')
  for (const line of lines) {
    const record: unknown = JSON.parse(line)
    assert.ok(
      typeof record === 'object' && record !== null && !Array.isArray(record),
      `not a JSON object: ${line}`
    )
  }
  // `/events` is the stream that the forced stop cuts.
  for (const route of ['/plain', '/events']) {
    assert.ok(
      lines.some(line => line.includes(`"route":"${route}"`)),
      `${route} has no line`
    )
  }
  // A slow first answer is asked for again, so there can be more than two.
  assert.equal(
    logs.stderr.match(/^delivered \d+$/gmu)?.at(-1),
    `delivered ${lines.length}`
  )

  passed = true
  process.stdout.write(
    `container smoke passed on oven/bun:${bunVersion}-slim, stopped in ${stopMs} ms\n`
  )
} finally {
  if (!passed) {
    const logs = await containerLogs()
    process.stderr.write(
      `container stdout:\n${logs.stdout}\ncontainer stderr:\n${logs.stderr}\n`
    )
  }
  await cleanUp()
}
