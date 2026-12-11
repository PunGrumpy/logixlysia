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

interface HeldWrites {
  /** How many times the sink called `FileHandle.write`. */
  calls: () => number
  /** Lets the held first write reach the file. */
  release: () => void
}

// Holds the sink's first write until `release()`, the way a slow disk would,
// and counts every write call.
const withHeldFirstWrite = async (
  run: (sink: FileSink, filePath: string, held: HeldWrites) => Promise<void>
): Promise<void> => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'batching.log')
  const sink = getFileSink(filePath)
  try {
    const probe = await open(filePath, 'a')
    const prototype = Object.getPrototypeOf(probe) as { write: SinkWrite }
    await probe.close()
    const { write: realWrite } = prototype
    const gate: PromiseWithResolvers<void> = Promise.withResolvers()
    let calls = 0
    prototype.write = async function write(data, ...args) {
      calls += 1
      if (calls === 1) {
        await gate.promise
      }
      return realWrite.call(this, data, ...args)
    }
    try {
      await run(sink, filePath, { calls: () => calls, release: gate.resolve })
    } finally {
      prototype.write = realWrite
      gate.resolve()
    }
  } finally {
    await sink.close()
    await removeTempDir(dir)
  }
}

const nextMacrotask = (): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  setImmediate(resolve)
  return promise
}

// Writes lines `from` to `to`, one per macrotask, as one request each would.
const writeOnePerMacrotask = async (
  sink: FileSink,
  from: number,
  to: number,
  written: Promise<void>[]
): Promise<void> => {
  if (from > to) {
    return
  }
  written.push(sink.write(`line ${from}\n`, {}))
  await nextMacrotask()
  await writeOnePerMacrotask(sink, from + 1, to, written)
}

test('lines that arrive while a write is in flight go out in one write', async () => {
  await withHeldFirstWrite(async (sink, filePath, held) => {
    const written = [sink.write('line 0\n', {})]
    await nextMacrotask()
    await writeOnePerMacrotask(sink, 1, 50, written)
    held.release()
    await Promise.all(written)

    expect(held.calls()).toBe(2)
    const expected = Array.from({ length: 51 }, (_, index) => `line ${index}\n`)
    expect(await readFile(filePath, 'utf-8')).toBe(expected.join(''))
  })
})

test('a line resolves only once its bytes are in the file', async () => {
  await withHeldFirstWrite(async (sink, filePath, held) => {
    const first = sink.write('first\n', {})
    await nextMacrotask()
    let secondDone = false
    const second = (async () => {
      await sink.write('second\n', {})
      secondDone = true
    })()
    await nextMacrotask()
    expect(secondDone).toBe(false)

    held.release()
    await first
    await second
    expect(await readFile(filePath, 'utf-8')).toBe('first\nsecond\n')
  })
})
