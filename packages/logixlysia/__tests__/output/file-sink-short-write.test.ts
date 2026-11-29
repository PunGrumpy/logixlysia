import { expect, test } from 'bun:test'
import type { FileHandle } from 'node:fs/promises'
import { open, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { FileSink } from '../../src/output/file-sink'
import { getFileSink } from '../../src/output/file-sink'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

type SinkWrite = (
  this: FileHandle,
  data: string | Buffer,
  offset?: number,
  length?: number
) => Promise<{ bytesWritten: number }>

const withFirstWriteLimit = async (
  limit: number,
  run: (sink: FileSink, filePath: string) => Promise<void>
): Promise<void> => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'short-write.log')
  const sink = getFileSink(filePath)
  try {
    const probe = await open(filePath, 'a')
    const prototype = Object.getPrototypeOf(probe) as { write: SinkWrite }
    await probe.close()
    const { write: realWrite } = prototype
    let first = true
    prototype.write = function write(data, ...args) {
      if (!first) {
        return realWrite.call(this, data, ...args)
      }
      first = false
      const buffer = typeof data === 'string' ? Buffer.from(data) : data
      const [offset = 0, length = buffer.length - offset] = args
      return realWrite.call(this, buffer, offset, Math.min(limit, length))
    }
    try {
      await run(sink, filePath)
    } finally {
      prototype.write = realWrite
    }
  } finally {
    await sink.close()
    await removeTempDir(dir)
  }
}

test('writes the rest of a batch after a short write', async () => {
  await withFirstWriteLimit(3, async (sink, filePath) => {
    await Promise.all([sink.write('first\n', {}), sink.write('second\n', {})])
    expect(await readFile(filePath, 'utf-8')).toBe('first\nsecond\n')
  })
})

test('counts bytes, not characters', async () => {
  const line = '{"m":"ü"}\n'
  await withFirstWriteLimit(7, async (sink, filePath) => {
    await sink.write(line, {})
    expect(await readFile(filePath, 'utf-8')).toBe(line)
  })
})

test('rejects the batch when the file accepts no bytes', async () => {
  await withFirstWriteLimit(0, async sink => {
    const results = await Promise.allSettled([
      sink.write('first\n', {}),
      sink.write('second\n', {})
    ])
    expect(results.map(result => result.status)).toEqual([
      'rejected',
      'rejected'
    ])
  })
})
