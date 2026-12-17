import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const SCRIPT = path.join(import.meta.dir, 'check-changeset.ts')
const SOURCE = 'packages/logixlysia/src/index.ts'
const BUILD_CONFIG = 'packages/logixlysia/bunup.config.ts'
const MANIFEST = 'packages/logixlysia/package.json'
const CHANGESET = '.changeset/quick-foxes-log.md'

const manifest = {
  dependencies: { pino: '^10.0.0' },
  devDependencies: { bunup: '^0.16.0' },
  exports: { '.': { import: './dist/index.js', types: './dist/index.d.ts' } },
  name: 'logixlysia',
  scripts: { build: 'bunup' },
  version: '1.2.3'
}

// The script diffs the repo it runs in, so each test gets its own: `main` holds
// the base commit and `feature` is checked out.
let dir: string

// The user's git config (hooks, signing) must not reach the fixture.
const GIT_ENV = {
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_AUTHOR_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  PATH: process.env.PATH ?? ''
}

const git = (...args: string[]): void => {
  const result = Bun.spawnSync(['git', ...args], { cwd: dir, env: GIT_ENV })
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr.toString()}`)
  }
}

const write = async (file: string, content: string): Promise<void> => {
  const target = path.join(dir, file)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content)
}

const writeManifest = (fields: Record<string, unknown>): Promise<void> =>
  write(MANIFEST, JSON.stringify({ ...manifest, ...fields }, null, 2))

const writeChangeset = (name: string): Promise<void> =>
  write(CHANGESET, `---\n'${name}': patch\n---\n\nFix a thing.\n`)

const commit = (message: string): void => {
  git('add', '--all')
  git('commit', '--quiet', '--message', message)
}

const run = async (env: Record<string, string> = {}) => {
  const child = Bun.spawn([process.execPath, SCRIPT], {
    cwd: dir,
    env: { ...GIT_ENV, ...env },
    stderr: 'pipe',
    stdout: 'ignore'
  })
  const [exitCode, stderr] = await Promise.all([
    child.exited,
    new Response(child.stderr).text()
  ])
  return { exitCode, stderr }
}

const expectPass = async (): Promise<void> => {
  expect(await run()).toEqual({ exitCode: 0, stderr: '' })
}

const expectMissingChangeset = async (named: string): Promise<void> => {
  const { exitCode, stderr } = await run()
  expect(stderr).toContain(`(first: ${named}) with no changeset`)
  expect(exitCode).toBe(1)
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'check-changeset-'))
  git('init', '--quiet', '--initial-branch=main')
  await write(SOURCE, 'export const a = 1\n')
  await write(BUILD_CONFIG, 'export default {}\n')
  await write('packages/logixlysia/README.md', '# Logixlysia\n')
  await write('packages/logixlysia/CHANGELOG.md', '# logixlysia\n')
  await writeManifest({})
  commit('base')
  git('checkout', '--quiet', '-b', 'feature')
})

afterEach(async () => {
  await rm(dir, { force: true, recursive: true })
})

describe('check-changeset', () => {
  test('fails a source change without a changeset', async () => {
    await write(SOURCE, 'export const a = 2\n')
    commit('fix: a')

    await expectMissingChangeset(SOURCE)
  })

  test('fails a new source file that is not committed yet', async () => {
    await write('packages/logixlysia/src/new.ts', 'export const b = 1\n')

    await expectMissingChangeset('packages/logixlysia/src/new.ts')
  })

  test('passes a source change with a changeset', async () => {
    await write(SOURCE, 'export const a = 2\n')
    await writeChangeset('logixlysia')
    commit('fix: a')

    await expectPass()
  })

  test('fails when the changeset names another package', async () => {
    await write(SOURCE, 'export const a = 2\n')
    await writeChangeset('docs')
    commit('fix: a')

    await expectMissingChangeset(SOURCE)
  })

  test('fails a build config change without a changeset', async () => {
    await write(BUILD_CONFIG, 'export default { minify: true }\n')
    commit('build: minify')

    await expectMissingChangeset(BUILD_CONFIG)
  })

  test('fails a runtime dependency bump without a changeset', async () => {
    await writeManifest({ dependencies: { pino: '^10.4.0' } })
    commit('build(deps): bump pino')

    await expectMissingChangeset(`"dependencies" in ${MANIFEST}`)
  })

  test('passes a runtime dependency bump with a changeset', async () => {
    await writeManifest({ dependencies: { pino: '^10.4.0' } })
    await writeChangeset('logixlysia')
    commit('build(deps): bump pino')

    await expectPass()
  })

  test('fails when a manifest field is added or removed', async () => {
    await writeManifest({ peerDependencies: { elysia: '^1.4.0' } })
    await expectMissingChangeset(`"peerDependencies" in ${MANIFEST}`)

    await writeManifest({ exports: undefined })
    await expectMissingChangeset(`"exports" in ${MANIFEST}`)
  })

  test('fails when the export conditions change order', async () => {
    await writeManifest({
      exports: {
        '.': { types: './dist/index.d.ts', import: './dist/index.js' }
      }
    })
    commit('fix: resolve types first')

    await expectMissingChangeset(`"exports" in ${MANIFEST}`)
  })

  test.each([
    ['devDependencies', { bunup: '^0.17.0' }],
    ['scripts', { build: 'bunup --watch' }],
    ['version', '1.2.4']
  ])('passes a change to %s only', async (field, value) => {
    await writeManifest({ [field]: value })
    commit('chore: manifest')

    await expectPass()
  })

  test('passes a reformatted manifest', async () => {
    await write(MANIFEST, JSON.stringify(manifest))
    commit('style: manifest')

    await expectPass()
  })

  test('passes a README change', async () => {
    await write('packages/logixlysia/README.md', '# Logger\n')
    commit('docs: readme')

    await expectPass()
  })

  test('passes a release commit, which deletes the changeset', async () => {
    await writeChangeset('logixlysia')
    commit('docs: changeset')
    git('branch', '--force', 'main')
    await write(SOURCE, 'export const a = 2\n')
    await write(
      'packages/logixlysia/CHANGELOG.md',
      '# logixlysia\n\n## 1.2.4\n'
    )
    await writeManifest({ version: '1.2.4' })
    await rm(path.join(dir, CHANGESET))
    commit('Version Packages')

    await expectPass()
  })

  test('fails a source change that also edits the changelog', async () => {
    await write(SOURCE, 'export const a = 2\n')
    await write('packages/logixlysia/CHANGELOG.md', '# logixlysia \n')
    commit('fix: a')

    await expectMissingChangeset(SOURCE)
  })

  test('fails a raised version without its changelog heading', async () => {
    await write(SOURCE, 'export const a = 2\n')
    await write(
      'packages/logixlysia/CHANGELOG.md',
      '# logixlysia\n\n## 1.2.3\n'
    )
    await writeManifest({ version: '1.2.4' })
    commit('fix: a')

    await expectMissingChangeset(SOURCE)
  })

  test('fails in CI when there is no base commit', async () => {
    git('branch', '--delete', '--force', 'main')

    const { exitCode, stderr } = await run({ CI: 'true' })

    expect(stderr).toContain('no base commit')
    expect(exitCode).toBe(1)
  })

  test('passes outside CI when there is no base commit', async () => {
    git('branch', '--delete', '--force', 'main')
    await write(SOURCE, 'export const a = 2\n')

    await expectPass()
  })
})
