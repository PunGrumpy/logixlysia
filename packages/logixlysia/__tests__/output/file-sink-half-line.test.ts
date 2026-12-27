import { describe, expect, test } from 'bun:test'
import type { FileHandle } from 'node:fs/promises'
import { chmod, open, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { getFileSink } from '../../src/output/file-sink'
import { settle } from '../../src/utils/settle'
import { seededRandom } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const METHODS = ['close', 'read', 'stat', 'write'] as const

type Method = (typeof METHODS)[number]

type Call = (this: FileHandle, ...args: unknown[]) => Promise<unknown>

/** Runs `run` on a log file that an earlier process left with `text` in it. */
const withLogFile = async (
  text: string,
  run: (filePath: string) => Promise<void>
): Promise<void> => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'app.log')
  try {
    await writeFile(filePath, text)
    await run(filePath)
  } finally {
    await getFileSink(filePath).close()
    await removeTempDir(dir)
  }
}

/** While `run` runs, a call on any open file fails when `fails` says so. */
const withFaults = async (
  filePath: string,
  fails: (method: Method) => boolean,
  run: () => Promise<void>
): Promise<void> => {
  const probe = await open(filePath, 'a')
  const prototype = Object.getPrototypeOf(probe) as Record<Method, Call>
  await probe.close()
  const real = METHODS.map(method => [method, prototype[method]] as const)
  for (const [method, call] of real) {
    prototype[method] = async function faulty(...args) {
      if (!fails(method)) {
        return await call.apply(this, args)
      }
      if (method === 'close') {
        await call.apply(this, args)
      }
      const [data, offset, length] = args as [Buffer, number, number]
      if (method === 'write' && length > 1) {
        // A full disk takes what fits, and only the next write fails.
        return await call.call(this, data, offset, Math.floor(length / 2))
      }
      throw new Error(`EIO: ${method}`)
    }
  }
  try {
    await run()
  } finally {
    for (const [method, call] of real) {
      prototype[method] = call
    }
  }
}

test.each(['read', 'close'] as const)(
  'a line is not joined to a half line when %s fails while the end is checked',
  async failing => {
    await withLogFile('whole\nhal', async filePath => {
      await withFaults(
        filePath,
        method => method === failing,
        () => getFileSink(filePath).write('next\n', {})
      )
      expect(await readFile(filePath, 'utf-8')).toBe('whole\nhal\nnext\n')
    })
  }
)

// Root may read such a file all the same.
describe.skipIf(process.getuid?.() === 0)(
  'a file that may be written and not read',
  () => {
    test('is continued as an earlier process left it', async () => {
      await withLogFile('whole\n', async filePath => {
        await chmod(filePath, 0o200)
        await getFileSink(filePath).write('next\n', {})
        await chmod(filePath, 0o600)
        expect(await readFile(filePath, 'utf-8')).toBe('whole\nnext\n')
      })
    })

    test('gets a new line after a half line of its own, also when a rotation fails', async () => {
      await withLogFile('', async filePath => {
        await chmod(filePath, 0o200)
        const options = {
          logRotation: { maxSize: 1 },
          onRotationError: () => {
            // The close that starts the rotation fails, so the file stays.
          }
        }
        await withFaults(
          filePath,
          method => method === 'write' || method === 'close',
          () => settle(getFileSink(filePath).write('half\n', options))
        )
        await getFileSink(filePath).write('next\n', {})
        await chmod(filePath, 0o600)
        expect(await readFile(filePath, 'utf-8')).toBe('half\nnext\n')
      })
    })
  }
)

interface Outcome {
  onDisk: string[]
  written: string[]
}

/** Writes some lines while one in four calls on the file fails. */
const writeWithFaults = async (seed: number): Promise<Outcome> => {
  const { pick, upTo } = seededRandom(seed)
  const outcome: Outcome = { onDisk: [], written: [] }
  await withLogFile(pick(['', 'half', 'whole\n']), async filePath => {
    const options = {
      logRotation: { maxSize: pick([20, 1000]) },
      onRotationError: () => {
        // A failed rotation is reported here and costs no line.
      }
    }
    const writeLines = async (): Promise<void> => {
      for await (const index of Array.from({ length: 1 + upTo(8) }).keys()) {
        const sink = getFileSink(filePath)
        const write = sink.write(`line ${index}\n`, options)
        const [{ status }] = await Promise.allSettled([write])
        if (status === 'fulfilled') {
          outcome.written.push(`line ${index}`)
        }
        // The next write opens the file again and checks its end.
        await (upTo(3) === 0 ? settle(sink.close()) : undefined)
      }
      // A lost line is reported before the rotation that follows it.
      await getFileSink(filePath).flush()
    }
    await withFaults(filePath, () => upTo(4) === 0, writeLines)

    const dir = path.dirname(filePath)
    const names = await readdir(dir)
    const texts = await Promise.all(
      names.map(name => readFile(path.join(dir, name), 'utf-8'))
    )
    outcome.onDisk = texts.flatMap(text => text.split('\n'))
  })
  return outcome
}

test('a written line stands on a line of its own, whichever call on the file fails', async () => {
  const wrong: unknown[] = []
  for await (const seed of Array.from({ length: 100 }).keys()) {
    const { onDisk, written } = await writeWithFaults(seed)
    const whole = onDisk.filter(line => written.includes(line))
    if (!Bun.deepEquals(whole.toSorted(), written)) {
      wrong.push({ onDisk, seed, written })
    }
  }
  expect(wrong).toEqual([])
})
