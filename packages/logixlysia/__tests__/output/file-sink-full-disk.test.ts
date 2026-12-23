import { expect, test } from 'bun:test'
import type { FileHandle } from 'node:fs/promises'
import { appendFile, open, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { FileSink } from '../../src/output/file-sink'
import { getFileSink } from '../../src/output/file-sink'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

type Write = (
  this: FileHandle,
  data: Buffer,
  offset: number,
  length: number
) => Promise<{ bytesWritten: number }>

/**
 * A disk with room for `room` more bytes: the write that reaches the end is
 * cut short, and the next one fails, as `write(2)` does. `free()` makes room.
 */
const withFullDisk = async (
  room: number,
  run: (sink: FileSink, filePath: string, free: () => void) => Promise<void>
): Promise<void> => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'app.log')
  const sink = getFileSink(filePath)
  const probe = await open(filePath, 'a')
  const prototype = Object.getPrototypeOf(probe) as { write: Write }
  await probe.close()
  const { write: realWrite } = prototype
  let left = room
  prototype.write = async function write(data, offset, length) {
    if (left === 0) {
      throw Object.assign(new Error('no space left on device'), {
        code: 'ENOSPC'
      })
    }
    const result = await realWrite.call(
      this,
      data,
      offset,
      Math.min(left, length)
    )
    left -= result.bytesWritten
    return result
  }
  try {
    await run(sink, filePath, () => {
      left = Number.POSITIVE_INFINITY
    })
  } finally {
    prototype.write = realWrite
    await sink.close()
    await removeTempDir(dir)
  }
}

const statusesOf = async (writes: Promise<void>[]): Promise<string[]> => {
  const results = await Promise.allSettled(writes)
  return results.map(({ status }) => status)
}

test('a line written after the disk was full starts on a line of its own', async () => {
  await withFullDisk(10, async (sink, filePath, free) => {
    await statusesOf([sink.write('first\n', {}), sink.write('second\n', {})])
    free()
    await sink.write('third\n', {})
    expect(await readFile(filePath, 'utf-8')).toBe('first\nseco\nthird\n')
  })
})

test('only the lines that are not whole in the file are reported lost', async () => {
  await withFullDisk(10, async sink => {
    expect(
      await statusesOf([
        sink.write('first\n', {}),
        sink.write('second\n', {}),
        sink.write('third\n', {})
      ])
    ).toEqual(['fulfilled', 'rejected', 'rejected'])
  })
})

test('a disk that fills up between two lines leaves no empty line', async () => {
  await withFullDisk(6, async (sink, filePath, free) => {
    expect(
      await statusesOf([sink.write('first\n', {}), sink.write('second\n', {})])
    ).toEqual(['fulfilled', 'rejected'])
    free()
    await sink.write('third\n', {})
    expect(await readFile(filePath, 'utf-8')).toBe('first\nthird\n')
  })
})

test('a file that ends inside a line, left by an earlier process, is continued on a new one', async () => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'app.log')
  const sink = getFileSink(filePath)
  try {
    await appendFile(filePath, 'whole\nhal')
    await sink.write('next\n', {})
    await sink.write('last\n', {})
    expect(await readFile(filePath, 'utf-8')).toBe('whole\nhal\nnext\nlast\n')
  } finally {
    await sink.close()
    await removeTempDir(dir)
  }
})

test('the newline that ends a cut line counts toward maxSize', async () => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'app.log')
  const sink = getFileSink(filePath)
  const options = { logRotation: { maxSize: 10 } }
  try {
    await appendFile(filePath, 'half')
    await Promise.all([
      sink.write('first\n', options),
      sink.write('next\n', options)
    ])
    // The first line carries the file to 11 bytes, so the next one goes to a
    // new file, as it does when the two are written one by one.
    expect(await readFile(filePath, 'utf-8')).toBe('next\n')
  } finally {
    await sink.close()
    await removeTempDir(dir)
  }
})
