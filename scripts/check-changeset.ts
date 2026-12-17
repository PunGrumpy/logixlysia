import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const SHIPPED_SOURCE = 'packages/logixlysia/src/'
const BUILD_CONFIG = 'packages/logixlysia/bunup.config.ts'
const MANIFEST = 'packages/logixlysia/package.json'
// Every other manifest field reaches the people who install the package.
const UNSHIPPED_FIELDS = new Set(['version', 'devDependencies', 'scripts'])
const RELEASE_MARKER = 'packages/logixlysia/CHANGELOG.md'
const CHANGESET_FILE = /^\.changeset\/(?!README\.md$)[^/]+\.md$/u
const CHANGESET_BUMP = /^['"]logixlysia['"]:\s*(?:patch|minor|major)\s*$/mu

const git = (...args: string[]): string | undefined => {
  try {
    return execFileSync('git', args, {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return undefined
  }
}

const lines = (text: string | undefined): string[] =>
  text ? text.split('\n').filter(Boolean) : []

const resolveBase = (): string | undefined => {
  const named = process.env.CHANGESET_BASE
  if (named) {
    return git('rev-parse', '--verify', `${named}^{commit}`)
  }
  return (
    git('merge-base', 'origin/main', 'HEAD') ??
    git('merge-base', 'main', 'HEAD')
  )
}

const parseManifest = (text: string | undefined): Record<string, unknown> =>
  text ? JSON.parse(text) : {}

const readManifests = (from: string) => ({
  after: parseManifest(readFileSync(MANIFEST, 'utf-8')),
  before: parseManifest(git('show', `${from}:${MANIFEST}`))
})

const changedManifestFields = (from: string): string[] => {
  const { before, after } = readManifests(from)
  const fields = new Set([...Object.keys(before), ...Object.keys(after)])
  // Comparing text keeps key order, which decides how `exports` resolves.
  return [...fields].filter(
    field =>
      !UNSHIPPED_FIELDS.has(field) &&
      JSON.stringify(before[field]) !== JSON.stringify(after[field])
  )
}

const fail = (message: string): never => {
  process.stderr.write(`check-changeset: ${message}\n`)
  process.exit(1)
}

const base = resolveBase()
if (base === undefined) {
  if (process.env.CI) {
    fail('no base commit. Fetch main with full history or set CHANGESET_BASE.')
  }
  process.exit(0)
}

const changed = [
  ...lines(git('diff', '--name-only', base)),
  ...lines(git('ls-files', '--others', '--exclude-standard'))
]
const shipped = changed.filter(
  file => file.startsWith(SHIPPED_SOURCE) || file === BUILD_CONFIG
)
if (changed.includes(MANIFEST)) {
  shipped.push(
    ...changedManifestFields(base).map(field => `"${field}" in ${MANIFEST}`)
  )
}
const bumpsVersion = (from: string): boolean => {
  const { before, after } = readManifests(from)
  return before.version !== after.version
}

// A hand edit of the changelog is not a release. `changeset version` writes
// the changelog and the version in one commit.
const isRelease =
  changed.includes(RELEASE_MARKER) &&
  changed.includes(MANIFEST) &&
  bumpsVersion(base)
const hasChangeset = changed.some(
  file =>
    CHANGESET_FILE.test(file) &&
    existsSync(file) &&
    CHANGESET_BUMP.test(readFileSync(file, 'utf-8'))
)

if (shipped.length > 0 && !isRelease && !hasChangeset) {
  fail(
    `${shipped.length} change(s) to what the logixlysia package ships (first: ${shipped[0]}) with no changeset. Add .changeset/<slug>.md with the front matter line 'logixlysia': patch or 'logixlysia': minor, then a sentence for the changelog.`
  )
}
