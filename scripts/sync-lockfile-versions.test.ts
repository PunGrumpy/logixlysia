import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const SCRIPT = path.join(import.meta.dir, 'sync-lockfile-versions.ts')

// The shape bun.lock gives workspaces: the root has no version, and the
// `packages` section repeats names that must be left alone.
const LOCKFILE = `{
  "lockfileVersion": 1,
  "configVersion": 1,
  "workspaces": {
    "": {
      "name": "monorepo",
      "devDependencies": {
        "turbo": "^2.0.0",
      },
    },
    "packages/a": {
      "name": "a",
      "version": "1.0.0",
      "dependencies": {
        "b": "workspace:*",
      },
    },
    "packages/b": {
      "name": "b",
      "version": "2.0.0",
    },
  },
  "packages": {
    "a": ["a@workspace:packages/a"],
    "b": ["b@workspace:packages/b"],
  }
}
`

let dir: string

const lockfile = (): Promise<string> =>
  readFile(path.join(dir, 'bun.lock'), 'utf-8')

const setVersion = (workspace: string, version: string): Promise<void> =>
  writeFile(
    path.join(dir, workspace, 'package.json'),
    JSON.stringify({ name: path.basename(workspace), version })
  )

const run = async (...args: string[]) => {
  const child = Bun.spawn([process.execPath, SCRIPT, ...args], {
    cwd: dir,
    stderr: 'pipe',
    stdout: 'pipe'
  })
  const [exitCode, stdout] = await Promise.all([
    child.exited,
    new Response(child.stdout).text()
  ])
  return { exitCode, stdout }
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'sync-lockfile-'))
  await writeFile(path.join(dir, 'bun.lock'), LOCKFILE)
  await Promise.all(
    ['packages/a', 'packages/b'].map(workspace =>
      mkdir(path.join(dir, workspace), { recursive: true })
    )
  )
  await Promise.all([
    setVersion('packages/a', '1.0.0'),
    setVersion('packages/b', '2.0.0')
  ])
})

afterEach(async () => {
  await rm(dir, { force: true, recursive: true })
})

describe('sync-lockfile-versions', () => {
  test.each([[[]], [['--check']]])(
    'leaves a lockfile that matches every package.json alone (args %j)',
    async args => {
      const result = await run(...args)

      expect(result.exitCode).toBe(0)
      expect(result.stdout).toBe(
        'bun.lock: workspace versions match package.json\n'
      )
      expect(await lockfile()).toBe(LOCKFILE)
    }
  )

  test('writes the package.json version into that workspace only', async () => {
    await setVersion('packages/a', '1.1.0')

    const result = await run()

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toBe('bun.lock: packages/a 1.0.0 -> 1.1.0\n')
    expect(await lockfile()).toBe(
      LOCKFILE.replace(
        '"name": "a",\n      "version": "1.0.0"',
        '"name": "a",\n      "version": "1.1.0"'
      )
    )
  })

  test('--check reports a stale version and exits 1 without writing', async () => {
    await setVersion('packages/b', '3.0.0')

    const result = await run('--check')

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('bun.lock: packages/b 2.0.0 -> 3.0.0\n')
    expect(await lockfile()).toBe(LOCKFILE)
  })

  test('fails when it finds no workspace version to compare', async () => {
    await writeFile(path.join(dir, 'bun.lock'), '{ "workspaces": {} }\n')

    const result = await run('--check')

    expect(result.exitCode).not.toBe(0)
    expect(result.stdout).toBe('')
  })
})
