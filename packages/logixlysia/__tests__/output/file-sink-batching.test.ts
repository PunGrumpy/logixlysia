import { heapStats } from 'bun:jsc'
import { expect, test } from 'bun:test'
import type { FileHandle } from 'node:fs/promises'
import { mkdir, open, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { FileSink, FileSinkOptions } from '../../src/output/file-sink'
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
  /** The most bytes the sink handed to one `FileHandle.write` call. */
  largest: () => number
  /** Lets the held first write reach the file. */
  release: () => void
}

// Holds the sink's first write until `release()`, the way a slow disk would,
// and records every write call.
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
    let largest = 0
    prototype.write = async function write(data, offset, length) {
      calls += 1
      largest = Math.max(largest, length ?? data.length)
      if (calls === 1) {
        await gate.promise
      }
      return realWrite.call(this, data, offset, length)
    }
    try {
      await run(sink, filePath, {
        calls: () => calls,
        largest: () => largest,
        release: gate.resolve
      })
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

interface Backlog {
  line: (index: number) => string
  options: FileSinkOptions
  written: Promise<void>[]
}

const backlogOf = (
  line: (index: number) => string,
  options: FileSinkOptions = {}
): Backlog => ({ line, options, written: [] })

// Writes lines `from` to `to`, one per macrotask, as one request each would.
const writeOnePerMacrotask = async (
  sink: FileSink,
  backlog: Backlog,
  from: number,
  to: number
): Promise<void> => {
  if (from > to) {
    return
  }
  backlog.written.push(sink.write(backlog.line(from), backlog.options))
  await nextMacrotask()
  await writeOnePerMacrotask(sink, backlog, from + 1, to)
}

// Writes the first line, waits for the sink to hold its write, then writes
// the rest one per macrotask behind it and lets the held write go.
const writeBehindHeldWrite = async (
  sink: FileSink,
  held: HeldWrites,
  backlog: Backlog,
  count: number
): Promise<void> => {
  await writeOnePerMacrotask(sink, backlog, 0, 0)
  await writeOnePerMacrotask(sink, backlog, 1, count - 1)
  held.release()
  await Promise.all(backlog.written)
}

const readLogFiles = async (filePath: string): Promise<string[]> => {
  const dir = path.dirname(filePath)
  const names = await readdir(dir)
  return await Promise.all(
    names.map(name => readFile(path.join(dir, name), 'utf-8'))
  )
}

const linesOf = (files: string[]): string[] =>
  files.flatMap(text => text.split('\n').filter(line => line !== ''))

test('lines that arrive while a write is in flight go out in one write', async () => {
  await withHeldFirstWrite(async (sink, filePath, held) => {
    await writeBehindHeldWrite(
      sink,
      held,
      backlogOf(index => `line ${index}\n`),
      51
    )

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

// 100 bytes each, against a maxSize of '1k' (1024 bytes).
const smallLine = (index: number): string =>
  `${String(index).padStart(4, '0')}${'x'.repeat(95)}\n`

const largeLine = (index: number): string =>
  `${index}${'x'.repeat(400 * 1024)}\n`

test('a backlog that passes maxSize still rotates once the file passes it', async () => {
  await withHeldFirstWrite(async (sink, filePath, held) => {
    const options = { logRotation: { compress: false, maxSize: '1k' } }
    await writeBehindHeldWrite(sink, held, backlogOf(smallLine, options), 500)
    await sink.flush()

    const files = await readLogFiles(filePath)
    expect(files.length).toBeGreaterThan(40)
    for (const text of files) {
      expect(text.length).toBeLessThanOrEqual(1024 + 100)
    }
    const expected = Array.from({ length: 500 }, (_, index) =>
      smallLine(index).trimEnd()
    )
    expect(linesOf(files).toSorted()).toEqual(expected)
  })
})

test('the first batch counts the bytes already in the file it continues', async () => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'app.log')
  await writeFile(filePath, 'x'.repeat(1001))
  const sink = getFileSink(filePath)
  try {
    const options = { logRotation: { compress: false, maxSize: '1k' } }
    await Promise.all(
      Array.from({ length: 200 }, (_, index) =>
        sink.write(smallLine(index), options)
      )
    )
    await sink.flush()

    for (const text of await readLogFiles(filePath)) {
      expect(text.length).toBeLessThanOrEqual(1024 + 100)
    }
  } finally {
    await sink.close()
    await removeTempDir(dir)
  }
})

test('a file that will not open rejects each line and later batches still write', async () => {
  const dir = await createTempDir()
  const logsDir = path.join(dir, 'logs')
  const filePath = path.join(logsDir, 'app.log')
  await writeFile(logsDir, 'not a directory')
  const sink = getFileSink(filePath)
  try {
    const options = { logRotation: { compress: false, maxSize: '1k' } }
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, index) =>
        sink.write(smallLine(index), options)
      )
    )
    expect(results.every(result => result.status === 'rejected')).toBe(true)

    await rm(logsDir)
    await mkdir(logsDir)
    await sink.write(smallLine(30), options)
    expect(await readFile(filePath, 'utf-8')).toBe(smallLine(30))
  } finally {
    await sink.close()
    await removeTempDir(dir)
  }
})

test('a large backlog is written in parts of at most 1 MiB', async () => {
  await withHeldFirstWrite(async (sink, filePath, held) => {
    await writeBehindHeldWrite(sink, held, backlogOf(largeLine), 4)

    expect(held.largest()).toBeLessThanOrEqual(1024 * 1024)
    const expected = Array.from({ length: 4 }, (_, index) => largeLine(index))
    expect(await readFile(filePath, 'utf-8')).toBe(expected.join(''))
  })
})

test('a line larger than a part is written wherever it is in the backlog', async () => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'app.log')
  const sink = getFileSink(filePath)
  try {
    const huge = `${'x'.repeat(1024 * 1024)}\n`
    const lines = ['one\n', huge, huge, 'two\n']
    await Promise.all(lines.map(line => sink.write(line, {})))

    const text = await readFile(filePath, 'utf-8')
    expect(text.split(/(?<=\n)/u).map(line => line.length)).toEqual(
      lines.map(line => line.length)
    )
  } finally {
    await sink.close()
    await removeTempDir(dir)
  }
})

const heapInUse = (): number => {
  Bun.gc(true)
  return heapStats().heapSize
}

test('a backlog that is written in many parts is not copied for each part', async () => {
  const dir = await createTempDir()
  const sink = getFileSink(path.join(dir, 'app.log'))
  try {
    // Parts of 501 lines. A copy of the rest for each part takes about 26 MB.
    const options = { logRotation: { maxSize: 1000 } }
    const written = Array.from({ length: 40_000 }, () =>
      sink.write('x\n', options)
    )
    await written[0]
    const before = heapInUse()
    // This line is in the part before the last one.
    await written.at(-501)
    expect(heapInUse() - before).toBeLessThan(5_000_000)
    await Promise.all(written)
  } finally {
    await sink.close()
    await removeTempDir(dir)
  }
})
