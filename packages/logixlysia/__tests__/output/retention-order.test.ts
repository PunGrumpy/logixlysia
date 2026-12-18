import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { promises as fs, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  archivesSettled,
  queueArchive
} from '../../src/output/rotation-manager'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const STAMP = '2026-01-02-03-04-05-123'

// Every file gets one mtime, as files rotated within one clock tick do, and
// they are created newest first so the listing order cannot pick the winners.
const createSameMtime = (dir: string, names: readonly string[]): void => {
  const mtimeSeconds = Math.floor(Date.now() / 1000) - 60
  for (const name of names) {
    const filePath = path.join(dir, name)
    writeFileSync(filePath, name)
    utimesSync(filePath, mtimeSeconds, mtimeSeconds)
  }
}

const runCountRetention = async (
  filePath: string,
  queued: string,
  maxFiles: number
): Promise<string[]> => {
  queueArchive(filePath, queued, { maxFiles })
  await archivesSettled(filePath)
  const entries = await fs.readdir(path.dirname(filePath))
  return entries.filter(name => name.startsWith('app.log.')).toSorted()
}

describe('count retention with equal mtimes', () => {
  let dir: string

  beforeEach(async () => {
    dir = await createTempDir()
  })

  afterEach(async () => {
    await removeTempDir(dir)
  })

  test('keeps the archives with the highest rotation suffix', async () => {
    const filePath = path.join(dir, 'app.log')
    const names = [
      `app.log.${STAMP}-1000.gz`,
      `app.log.${STAMP}-999`,
      `app.log.${STAMP}-998.gz`,
      `app.log.${STAMP}-5`
    ]
    createSameMtime(dir, names)

    const remaining = await runCountRetention(
      filePath,
      path.join(dir, `app.log.${STAMP}-999`),
      2
    )

    expect(remaining).toEqual([
      `app.log.${STAMP}-1000.gz`,
      `app.log.${STAMP}-999`
    ])
  })

  test('ranks a name without a rotation suffix as older', async () => {
    const filePath = path.join(dir, 'app.log')
    const names = [`app.log.${STAMP}-7.gz`, `app.log.${STAMP}`]
    createSameMtime(dir, names)

    const remaining = await runCountRetention(
      filePath,
      path.join(dir, `app.log.${STAMP}`),
      1
    )

    expect(remaining).toEqual([`app.log.${STAMP}-7.gz`])
  })
})
