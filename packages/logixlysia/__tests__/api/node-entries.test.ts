import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'bun'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'

interface PackageJson {
  exports?: Record<string, string | { import?: unknown }>
}

interface NodeEntryReport {
  entry: string
  exports: number
}

const packageRoot = path.join(import.meta.dir, '..', '..')
const distDir = path.join(packageRoot, 'dist')
const distReady = existsSync(path.join(distDir, 'index.js'))
const packageJson = JSON.parse(
  readFileSync(path.join(packageRoot, 'package.json'), 'utf-8')
) as PackageJson
const entries = Object.values(packageJson.exports ?? {}).flatMap(entry => {
  if (typeof entry === 'string' || typeof entry.import !== 'string') {
    return []
  }
  return [entry.import]
})

describe('published entries under node', () => {
  test.skipIf(!distReady)(
    'loads every import target and finds exported names in each one',
    () => {
      expect(entries.length).toBeGreaterThanOrEqual(17)

      const script = `
        const { pathToFileURL } = await import('node:url')
        const entries = ${JSON.stringify(entries)}
        const report = []
        for (const entry of entries) {
          const mod = await import(pathToFileURL(entry).href)
          report.push({ entry, exports: Object.keys(mod).length })
        }
        console.log(JSON.stringify(report))
      `
      const proc = spawnSync(['node', '--input-type=module', '-e', script], {
        cwd: packageRoot,
        env: process.env
      })
      if (proc.exitCode !== 0) {
        throw new Error(`node child failed: ${proc.stderr}`)
      }
      const report = JSON.parse(proc.stdout.toString()) as NodeEntryReport[]

      expect(report.map(({ entry }) => entry)).toEqual(entries)
      for (const { entry, exports: exportCount } of report) {
        expect(exportCount, entry).toBeGreaterThanOrEqual(1)
      }
    },
    CHILD_PROCESS_TIMEOUT_MS
  )
})
