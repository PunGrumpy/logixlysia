import { expect, spyOn, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { open, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { getFileSink } from '../../src/output/file-sink'
import type { FileSink } from '../../src/output/file-sink'
import { seededRandom } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

type Write = (
  this: FileHandle,
  data: Buffer,
  offset: number,
  length: number
) => Promise<{ bytesWritten: number }>

interface Plan {
  /** What an earlier process left in the file. */
  before: string
  /** Whether the lines arrive at once or each after the one before it. */
  burst: boolean
  /** The size of each line, its newline included. */
  lines: readonly number[]
  /** No file can grow past this many bytes. It is more than `maxSize`. */
  limit: number
  maxSize: number
}

const lineOf = (index: number, size: number): string =>
  `${String(index).padEnd(size - 1, '.')}\n`

/**
 * Makes every file stop growing at `limit` bytes while `run` runs, as
 * `ulimit -f` does: the write that reaches the limit is cut short and the next
 * one fails.
 */
const withFileSizeLimit = async <T>(
  dir: string,
  limit: number,
  run: () => Promise<T>
): Promise<T> => {
  const probe = await open(path.join(dir, 'probe'), 'a')
  const prototype = Object.getPrototypeOf(probe) as { write: Write }
  await probe.close()
  const { write: realWrite } = prototype
  prototype.write = async function write(data, offset, length) {
    const { size } = await this.stat()
    if (size >= limit) {
      throw Object.assign(new Error('file too large'), { code: 'EFBIG' })
    }
    const room = Math.min(limit - size, length)
    return await realWrite.call(this, data, offset, room)
  }
  try {
    return await run()
  } finally {
    prototype.write = realWrite
  }
}

/** The lines that fit when a file is left as soon as it is past `maxSize`. */
const linesThatFit = ({ before, limit, lines, maxSize }: Plan): number[] => {
  let midLine = before !== '' && !before.endsWith('\n')
  let size = before.length
  const fit: number[] = []
  for (const [index, line] of lines.entries()) {
    size += line + (midLine && size > 0 ? 1 : 0)
    midLine = size > limit
    if (!midLine) {
      fit.push(index)
    }
    size = size > maxSize ? 0 : size
  }
  return fit
}

const writeAll = async (
  filePath: string,
  { burst, lines, maxSize }: Plan
): Promise<PromiseSettledResult<void>[]> => {
  const sink = getFileSink(filePath)
  const writes: Promise<PromiseSettledResult<void>[]>[] = []
  for await (const [index, size] of lines.entries()) {
    const line = lineOf(index, size)
    const written = Promise.allSettled([
      sink.write(line, {
        logRotation: { maxSize },
        onRotationError: () => {
          // A failed rotation costs no line.
        }
      })
    ])
    writes.push(written)
    if (!burst) {
      await written
    }
  }
  const results = await Promise.all(writes)
  await sink.close()
  return results.flat()
}

/** The lines the sink said are written, and those found whole on disk. */
const outcomeOf = async (
  plan: Plan
): Promise<{ live: number; onDisk: number[]; resolved: number[] }> => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'app.log')
  try {
    if (plan.before !== '') {
      await writeFile(filePath, plan.before)
    }
    const results = await withFileSizeLimit(dir, plan.limit, () =>
      writeAll(filePath, plan)
    )
    const names = await readdir(dir)
    const texts = await Promise.all(
      names.map(name => readFile(path.join(dir, name), 'utf-8'))
    )
    const whole = new Set(texts.flatMap(text => text.split(/(?<=\n)/u)))
    const indexes = [...plan.lines.keys()]
    return {
      live: texts[names.indexOf('app.log')]?.length ?? 0,
      onDisk: indexes.filter(index =>
        whole.has(lineOf(index, plan.lines[index] ?? 0))
      ),
      resolved: indexes.filter(index => results[index]?.status === 'fulfilled')
    }
  } finally {
    await removeTempDir(dir)
  }
}

/** Sizes are multiples of 10, so a file often ends at exactly `maxSize`. */
const planOf = (seed: number): Plan => {
  const { pick, upTo } = seededRandom(seed)
  const maxSize = 10 * (3 + upTo(10))
  const limit = maxSize + pick([1, 10, 50, 100])
  const half = '#'.repeat(1 + upTo(limit))
  return {
    before: pick(['', '', half, '#'.repeat(limit), `${half.slice(1)}\n`]),
    burst: upTo(2) === 0,
    limit,
    lines: Array.from({ length: 1 + upTo(12) }, () => 10 * (1 + upTo(20))),
    maxSize
  }
}

const later = Array.from({ length: 20 }, () => 51)

test.each([
  { before: '', case: 'a line passes maxSize', lines: [20_001, ...later] },
  { before: '#'.repeat(8192), case: 'an earlier process did', lines: later }
])(
  'only the line that meets the limit is lost once $case',
  async ({ before, lines }) => {
    const plan = { before, burst: false, limit: 8192, lines, maxSize: 5120 }
    const { onDisk, resolved } = await outcomeOf(plan)
    expect(resolved).toEqual([...lines.keys()].slice(1))
    expect(onDisk).toEqual(resolved)
  }
)

test('a rotation that fails once is tried again when the file takes no more', async () => {
  const lines = [6000, 6000, ...later]
  const plan = { before: '', burst: false, limit: 8192, lines, maxSize: 5120 }
  const rename = spyOn(fs, 'rename').mockRejectedValueOnce(new Error('EPERM'))
  try {
    const { onDisk, resolved } = await outcomeOf(plan)
    // The first line is past maxSize, and the second finds no room behind it.
    expect(rename).toHaveBeenCalledTimes(2)
    expect(resolved).toEqual([...lines.keys()].filter(index => index !== 1))
    expect(onDisk).toEqual(resolved)
  } finally {
    rename.mockRestore()
  }
})

test('a line that is lost is reported before the rotation that fails after it', async () => {
  const dir = await createTempDir()
  const rename = spyOn(fs, 'rename').mockRejectedValue(new Error('EPERM'))
  const reported: string[] = []
  const onRotationError = (): void => {
    reported.push('rotation')
  }
  const write = async (sink: FileSink, size: number): Promise<void> => {
    try {
      await sink.write(lineOf(0, size), {
        logRotation: { maxSize: 5120 },
        onRotationError
      })
    } catch {
      reported.push('line')
    }
  }
  try {
    await withFileSizeLimit(dir, 8192, async () => {
      const sink = getFileSink(path.join(dir, 'app.log'))
      await Promise.all([write(sink, 100), write(sink, 9000)])
      await sink.close()
    })
    expect(reported).toEqual(['line', 'rotation'])
  } finally {
    rename.mockRestore()
    await removeTempDir(dir)
  }
})

test('a limit on the file size costs only the lines that do not fit', async () => {
  const wrong: unknown[] = []
  for await (const seed of Array.from({ length: 60 }).keys()) {
    const plan = planOf(seed)
    const outcome = await outcomeOf(plan)
    const fit = linesThatFit(plan)
    if (
      outcome.live > plan.maxSize ||
      !Bun.deepEquals(outcome.onDisk, fit) ||
      !Bun.deepEquals(outcome.resolved, fit)
    ) {
      wrong.push({ fit, seed, ...outcome })
    }
  }
  expect(wrong).toEqual([])
})
