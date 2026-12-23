import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  symlink,
  writeFile
} from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { closeAllFileSinks, getFileSink } from '../../src/output/file-sink'
import { seededRandom } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const DIRECT = 'real/app.log'

/** Each link, and what it points to. All of them lead to `real/app.log`. */
const LINKS = {
  'current.log': DIRECT,
  folder: 'real',
  'latest.log': 'folder/app.log',
  'newest.log': 'current.log'
}

const NAMES = [
  DIRECT,
  'folder/app.log',
  'current.log',
  'latest.log',
  'newest.log'
]

let dir = ''

const at = (name: string): string => path.join(dir, name)

const start = async (): Promise<void> => {
  dir = await createTempDir()
  await Promise.all(
    Object.entries(LINKS).map(([name, target]) => symlink(target, at(name)))
  )
}

const stop = async (): Promise<void> => {
  await closeAllFileSinks()
  await removeTempDir(dir)
}

beforeEach(start)
afterEach(stop)

const read = async (name: string): Promise<string> => {
  try {
    return await readFile(at(name), 'utf-8')
  } catch (error) {
    return String(error)
  }
}

/** Every line in the files of both folders, sorted. Links are left out. */
const linesOnDisk = async (): Promise<string[]> => {
  const texts = ['.', 'real'].map(async folder => {
    const entries = await readdir(at(folder), { withFileTypes: true })
    const files = entries.filter(entry => entry.isFile())
    return await Promise.all(
      files.map(async ({ name }) => {
        const bytes = await readFile(path.join(at(folder), name))
        return (name.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString()
      })
    )
  })
  const all = await Promise.all(texts)
  return all.flat().join('').split('\n').filter(Boolean).toSorted()
}

const starts = {
  'a file': async () => {
    await mkdir(at('real'))
    await writeFile(at(DIRECT), 'zero\n')
  },
  'no file': async () => {
    await mkdir(at('real'))
  },
  'no folder': async () => {
    // Every link dangles.
  }
}

const pairs = NAMES.flatMap(first =>
  NAMES.filter(second => second !== first).map(second => ({ first, second }))
)

test.each(Object.entries(starts))(
  'two names of one file share its writer, starting with %s',
  async (found, prepare) => {
    const wrong: unknown[] = []
    for await (const { first, second } of pairs) {
      await stop()
      await start()
      await prepare()
      const one = getFileSink(at(first))
      const two = getFileSink(at(second))
      await one.write('one\n', {})
      await two.write('two\n', { logRotation: { compress: true, maxSize: 1 } })
      await two.flush()
      await one.write('three\n', {})

      const lines = await linesOnDisk()
      const live = await Promise.all([first, second].map(read))
      const zero = found === 'a file' ? ['zero'] : []
      if (
        !Bun.deepEquals(lines, ['one', 'three', 'two', ...zero]) ||
        !Bun.deepEquals(live, ['three\n', 'three\n'])
      ) {
        wrong.push({ first, lines, live, second })
      }
    }
    expect(wrong).toEqual([])
  }
)

test('a rotation moves a link that is the only name of its file', async () => {
  await mkdir(at('real'))
  const link = at('current.log')
  await getFileSink(link).write('one\n', { logRotation: { maxSize: 1 } })
  await getFileSink(link).write('two\n', {})
  const moved = await lstat(link)
  expect(moved.isSymbolicLink()).toBe(false)

  // From here on they are two files, so they need two writers.
  await getFileSink(at(DIRECT)).write('three\n', {})
  expect(await read('current.log')).toBe('two\n')
  expect(await read(DIRECT)).toBe('one\nthree\n')
})

interface Step {
  compress: boolean
  flush: boolean
  name: string
  rotate: boolean
}

const planOf = (seed: number): { names: string[]; steps: Step[] } => {
  const { pick, upTo } = seededRandom(seed)
  const names = [pick(NAMES), pick(NAMES), pick(NAMES)]
  const steps = Array.from({ length: 3 + upTo(12) }, () => ({
    compress: upTo(2) === 0,
    flush: upTo(2) === 0,
    name: pick(names),
    rotate: upTo(3) === 0
  }))
  return { names, steps }
}

test('no name of a file costs another name a line', async () => {
  const wrong: unknown[] = []
  for await (const seed of Array.from({ length: 40 }).keys()) {
    await stop()
    await start()
    await starts['no file']()
    const { names, steps } = planOf(seed)
    const lines: string[] = []
    const log = async (name: string, step?: Step): Promise<void> => {
      const line = `line ${lines.length} through ${name}`
      lines.push(line)
      const logRotation = { compress: step?.compress, maxSize: 1 }
      const sink = getFileSink(at(name))
      await sink.write(`${line}\n`, step?.rotate ? { logRotation } : {})
      if (step?.flush) {
        await sink.flush()
      }
    }
    for await (const step of steps) {
      await log(step.name, step)
    }
    for await (const name of names) {
      await log(name)
    }
    await Promise.all(names.map(name => getFileSink(at(name)).flush()))

    const found = new Set(await linesOnDisk())
    const lost = lines.filter(line => !found.has(line))
    const live = await Promise.all(names.map(read))
    const stale = names.filter(
      (name, index) => !live[index]?.includes(lines.at(index - 3) ?? '')
    )
    if (lost.length > 0 || stale.length > 0) {
      wrong.push({ lost, names, seed, stale })
    }
  }
  expect(wrong).toEqual([])
})
