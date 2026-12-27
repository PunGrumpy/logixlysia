import { afterEach, beforeEach, expect, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  archivesSettled,
  compressFile,
  queueArchive
} from '../../src/output/rotation-manager'
import { seededRandom } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

interface Rotated {
  /** An archive gets a copy of this time: Bun cuts it, Node rounds it. */
  compress: boolean
  /** Milliseconds between the last line of the file before and of this one. */
  gap: number
  order: number
}

let dir = ''

beforeEach(async () => {
  dir = await createTempDir()
})

afterEach(async () => {
  await removeTempDir(dir)
})

/** The orders of the files that `maxFiles` keeps, given oldest first. */
const keptOf = async (
  rotated: readonly Rotated[],
  maxFiles: number
): Promise<number[]> => {
  const live = path.join(dir, 'app.log')
  const nameOf = (order: number): string =>
    `${live}.2026-01-02-03-04-05-123-${order}`
  let time = 1_767_323_045_000
  for await (const { compress, gap, order } of rotated) {
    time += gap
    await fs.writeFile(nameOf(order), 'line\n')
    await fs.utimes(nameOf(order), time / 1000, time / 1000)
    if (compress) {
      await compressFile(nameOf(order))
    }
  }
  queueArchive(live, nameOf(rotated.at(-1)?.order ?? 0), { maxFiles })
  await archivesSettled(live)
  const names = await fs.readdir(dir)
  await Promise.all(names.map(name => fs.rm(path.join(dir, name))))
  return names
    .map(name => Number(/-(?<order>\d+)(?:\.gz)?$/u.exec(name)?.groups?.order))
    .toSorted((a, b) => a - b)
}

test('a newer archive outlives an older file last written in the same millisecond', async () => {
  const rotated = [
    { compress: false, gap: 0.2, order: 998 },
    { compress: true, gap: 0.5, order: 999 },
    { compress: true, gap: 5, order: 1000 }
  ]
  expect(await keptOf(rotated, 2)).toEqual([999, 1000])
})

test('the newest rotated files are kept, however close they are', async () => {
  const wrong: unknown[] = []
  for await (const seed of Array.from({ length: 60 }).keys()) {
    const { upTo } = seededRandom(seed)
    const rotated = Array.from({ length: 2 + upTo(5) }, (_, index) => ({
      compress: upTo(2) === 0,
      gap: upTo(20) / 10,
      order: 996 + index
    }))
    const maxFiles = 1 + upTo(rotated.length)
    const kept = await keptOf(rotated, maxFiles)
    const newest = rotated.slice(-maxFiles).map(({ order }) => order)
    if (!Bun.deepEquals(kept, newest)) {
      wrong.push({ kept, newest, rotated, seed })
    }
  }
  expect(wrong).toEqual([])
})
