import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const SCRIPT = path.join(import.meta.dir, 'should-publish.ts')
const FAKE_REGISTRY = path.join(import.meta.dir, 'fixtures/fake-registry.ts')
const TAG = 'logixlysia@1.2.3'

// The script reads the manifest and `origin` relative to its cwd, so each
// test gets a repo whose origin is a local bare repo.
let dir: string
let output: string

// The user's git config (url rewrites, hooks) must not reach the fixture.
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  PATH: process.env.PATH ?? ''
}

const git = (cwd: string, ...args: string[]): string => {
  const result = Bun.spawnSync(['git', ...args], {
    cwd,
    env: GIT_ENV
  })
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`)
  }
  return result.stdout.toString().trim()
}

const tagOrigin = async (tag: string): Promise<void> => {
  const origin = path.join(dir, 'origin.git')
  await writeFile(path.join(dir, 'blob'), 'x')
  const object = git(origin, 'hash-object', '-w', path.join(dir, 'blob'))
  git(origin, 'update-ref', `refs/tags/${tag}`, object)
}

const run = async (env: Record<string, string>) => {
  const child = Bun.spawn(
    [process.execPath, '--preload', FAKE_REGISTRY, SCRIPT],
    {
      cwd: path.join(dir, 'work'),
      env: { ...GIT_ENV, GITHUB_OUTPUT: output, ...env },
      stderr: 'pipe',
      stdout: 'pipe'
    }
  )
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ])
  return { exitCode, stderr, stdout }
}

const githubOutput = (): Promise<string> =>
  readFile(output, 'utf-8').catch(() => '')

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'should-publish-'))
  output = path.join(dir, 'github-output')
  const work = path.join(dir, 'work')
  await mkdir(path.join(work, 'packages/logixlysia'), { recursive: true })
  await writeFile(
    path.join(work, 'packages/logixlysia/package.json'),
    JSON.stringify({ name: 'logixlysia', version: '1.2.3' })
  )
  await mkdir(path.join(dir, 'origin.git'))
  git(path.join(dir, 'origin.git'), 'init', '--bare', '--quiet')
  git(work, 'init', '--quiet')
  git(work, 'remote', 'add', 'origin', path.join(dir, 'origin.git'))
})

afterEach(async () => {
  await rm(dir, { force: true, recursive: true })
})

describe('should-publish', () => {
  test('publishes the manifest version when npm and origin lack it', async () => {
    const result = await run({ FAKE_NPM_STATUS: '404' })

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toContain(
      'fetch https://registry.npmjs.org/logixlysia/1.2.3'
    )
    expect(result.stdout).toBe(
      `${TAG}: on npm false, tag on origin false, publish true\n`
    )
    expect(await githubOutput()).toBe(
      'publish=true\nversion=1.2.3\non_npm=false\n'
    )
  })

  test('does not publish a version npm already has', async () => {
    const result = await run({ FAKE_NPM_STATUS: '200' })

    expect(result.exitCode).toBe(0)
    expect(await githubOutput()).toBe(
      'publish=false\nversion=1.2.3\non_npm=true\n'
    )
  })

  test('does not publish a tagged version npm still answers 404 for', async () => {
    await tagOrigin(TAG)

    const result = await run({ FAKE_NPM_STATUS: '404' })

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toBe(
      `${TAG}: on npm false, tag on origin true, publish false\n`
    )
    expect(await githubOutput()).toBe(
      'publish=false\nversion=1.2.3\non_npm=false\n'
    )
  })

  test('checks RELEASE_CHECK_VERSION instead of the manifest', async () => {
    await tagOrigin(TAG)

    const result = await run({
      FAKE_NPM_STATUS: '404',
      RELEASE_CHECK_VERSION: '2.0.0'
    })

    expect(result.stderr).toContain(
      'fetch https://registry.npmjs.org/logixlysia/2.0.0'
    )
    expect(await githubOutput()).toBe(
      'publish=true\nversion=2.0.0\non_npm=false\n'
    )
  })

  test('fails without an answer when npm errors', async () => {
    const result = await run({ FAKE_NPM_STATUS: '503' })

    expect(result.exitCode).not.toBe(0)
    expect(await githubOutput()).toBe('')
  })

  test('fails without an answer when origin cannot be read', async () => {
    git(path.join(dir, 'work'), 'remote', 'remove', 'origin')

    const result = await run({ FAKE_NPM_STATUS: '404' })

    expect(result.exitCode).not.toBe(0)
    expect(await githubOutput()).toBe('')
  })
})
