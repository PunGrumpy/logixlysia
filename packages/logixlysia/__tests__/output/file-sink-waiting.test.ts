import { heapStats } from 'bun:jsc'
import { describe, expect, test } from 'bun:test'
import type { FileHandle } from 'node:fs/promises'
import { open, readFile } from 'node:fs/promises'
import path from 'node:path'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { getFileSink } from '../../src/output/file-sink'
import { seededRandom } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

type Write = (
  this: FileHandle,
  data: Uint8Array,
  offset: number,
  length: number
) => Promise<{ bytesWritten: number }>

/** Runs `run` on a log file on a disk that takes `limit` bytes of a write, after `ready`. */
const withDisk = async (
  ready: () => Promise<void> | void,
  limit: (length: number) => number,
  run: (filePath: string) => Promise<void>
): Promise<void> => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'app.log')
  const probe = await open(filePath, 'a')
  const prototype = Object.getPrototypeOf(probe) as { write: Write }
  await probe.close()
  const { write: real } = prototype
  prototype.write = async function write(data, offset, length) {
    await ready()
    return await real.call(this, data, offset, limit(length))
  }
  try {
    await run(filePath)
  } finally {
    prototype.write = real
    await getFileSink(filePath).close()
    await removeTempDir(dir)
  }
}

const heapInUse = (): number => {
  Bun.gc(true)
  return heapStats().heapSize
}

const RECORDS = 500
const CONTEXT_BYTES = 20_000

test('a record that waits for a slow disk leaves only its line in memory', async () => {
  const disk: PromiseWithResolvers<void> = Promise.withResolvers()
  await withDisk(
    () => disk.promise,
    length => length,
    async filePath => {
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              disableInternalLogger: true,
              fileFormat: 'json',
              logFilePath: filePath,
              showStartupMessage: false
            }
          })
        )
        .get('/', ({ log, query }) => {
          log.info('read', { text: `${query.n}${'x'.repeat(CONTEXT_BYTES)}` })
          return 'ok'
        })
      const visit = async (n: number): Promise<void> => {
        const response = await app.handle(
          new Request(`http://localhost/?n=${n}`)
        )
        await response.text()
      }
      const visits = async (count: number): Promise<void> => {
        await Promise.all(Array.from({ length: count }, (_, n) => visit(n)))
      }

      await visits(10)
      const before = heapInUse()
      await visits(RECORDS)
      const held = heapInUse() - before
      disk.resolve()
      await getFileSink(filePath).flush()

      const written = await readFile(filePath, 'utf-8')
      expect(written.match(/"text"/gu)).toHaveLength(RECORDS + 10)
      expect(held / (RECORDS * CONTEXT_BYTES)).toBeLessThan(1.8)
    }
  )
})

const PIECES = [
  'a',
  '\u00E9',
  '\u20AC',
  '\u{1F600}',
  // Half of a surrogate pair. The file gets U+FFFD in its place.
  '\uD83D',
  '\uDE00',
  '\u6F22\u5B57',
  'x'.repeat(50),
  '\u00FC'.repeat(33)
] as const

describe('the file holds every line as it was written', () => {
  test.each([1, 2, 3, 4, 5, 6, 7, 8])('seed %d', async seed => {
    const { pick, upTo } = seededRandom(seed)
    const text = (): string =>
      Array.from({ length: upTo(12) }, () => pick(PIECES)).join('')
    // Long enough for a few lines to fill what one write may take.
    const line = (index: number): string =>
      `${index} ${text()}${'y'.repeat(pick([0, 0, 0, 90_000, 400_000]))}\n`
    await withDisk(
      () => {},
      // A disk may take a part of a write and the rest with the next one.
      length => Math.max(1, length - upTo(3) * upTo(length)),
      async filePath => {
        const lines = Array.from({ length: 60 }, (_, index) => line(index))
        const sink = getFileSink(filePath)
        await Promise.all(lines.map(each => sink.write(each, {})))
        const file = await readFile(filePath)
        expect(file.equals(Buffer.from(lines.join('')))).toBe(true)
      }
    )
  })
})
