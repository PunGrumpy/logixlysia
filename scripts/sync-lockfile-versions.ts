import { readFileSync, writeFileSync } from 'node:fs'

const LOCKFILE = 'bun.lock'
const WORKSPACE_VERSION =
  /^(?<head> {4}"(?<dir>[^"]+)": \{\n {6}"name": "[^"]+",\n {6}"version": ")(?<version>[^"]+)(?<tail>",)$/gmu

const checkOnly = process.argv[2] === '--check'

const manifestVersion = (dir: string): string => {
  const manifest: unknown = JSON.parse(
    readFileSync(`${dir}/package.json`, 'utf-8')
  )
  const version =
    typeof manifest === 'object' && manifest !== null && 'version' in manifest
      ? manifest.version
      : undefined
  if (typeof version !== 'string') {
    throw new TypeError(`${dir}/package.json has no string "version"`)
  }
  return version
}

const lockfile = readFileSync(LOCKFILE, 'utf-8')
const changes: string[] = []
let matched = 0

const synced = lockfile.replaceAll(
  WORKSPACE_VERSION,
  (whole, head: string, dir: string, version: string, tail: string) => {
    matched += 1
    const wanted = manifestVersion(dir)
    if (wanted === version) {
      return whole
    }
    changes.push(`${LOCKFILE}: ${dir} ${version} -> ${wanted}`)
    return `${head}${wanted}${tail}`
  }
)

if (matched === 0) {
  throw new Error(
    `no workspace version found in ${LOCKFILE}; its format may have changed`
  )
}

for (const change of changes) {
  process.stdout.write(`${change}\n`)
}

if (changes.length === 0) {
  process.stdout.write(`${LOCKFILE}: workspace versions match package.json\n`)
} else if (checkOnly) {
  process.exit(1)
} else {
  writeFileSync(LOCKFILE, synced)
}
