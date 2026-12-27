import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { compressFile } from '../../src/output/rotation-manager'
import { seededRandom } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const ROTATED = 'app.log.1'

/** Compresses `content` onto a disk that takes only `room` more bytes. */
const compressWithRoom = async (
  content: Buffer,
  room: number
): Promise<{ files: string[]; reported: string[] }> => {
  const dir = await createTempDir()
  const reported: string[] = []
  const realOpen = fs.open
  try {
    await fs.writeFile(path.join(dir, ROTATED), content)
    fs.open = (async (file: string, ...rest: [string, number]) => {
      const handle = await realOpen(file, ...rest)
      if (file.endsWith('.gz')) {
        const realWrite = handle.write.bind(handle)
        let left = room
        handle.write = (async (
          data: Buffer,
          offset: number,
          length: number
        ) => {
          if (left === 0) {
            throw new Error('ENOSPC')
          }
          const taken = Math.min(left, length)
          left -= taken
          return await realWrite(data, offset, taken)
        }) as typeof handle.write
      }
      return handle
    }) as typeof fs.open
    await compressFile(path.join(dir, ROTATED), error =>
      reported.push(String(error))
    )
    return { files: await fs.readdir(dir), reported }
  } finally {
    fs.open = realOpen
    await removeTempDir(dir)
  }
}

/** Bytes that gzip cannot shrink, so an archive needs more room than they do. */
const noise = (seed: number, bytes: number): Buffer =>
  createHash('shake256', { outputLength: bytes }).update(String(seed)).digest()

const kept = { files: [ROTATED], reported: ['Error: ENOSPC'] }

test('a disk that fills up during compression is the reported failure: 200,000 bytes with room for 61,440', async () => {
  expect(await compressWithRoom(noise(0, 200_000), 61_440)).toEqual(kept)
})

test('a disk that fills up during compression is the reported failure at any size', async () => {
  const wrong: unknown[] = []
  for await (const seed of Array.from({ length: 20 }).keys()) {
    const { pick, upTo } = seededRandom(seed)
    const bytes = 1 + upTo(pick([1000, 400_000]))
    const room = upTo(bytes)
    const outcome = await compressWithRoom(noise(seed, bytes), room)
    if (!Bun.deepEquals(outcome, kept)) {
      wrong.push({ bytes, room, seed, ...outcome })
    }
  }
  expect(wrong).toEqual([])
})
