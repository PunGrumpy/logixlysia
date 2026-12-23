import { expect, test } from 'bun:test'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Options } from '../../src/interfaces'
import { createLogger } from '../../src/logger'
import { closeAllFileSinks } from '../../src/output/file-sink'
import { spyConsole } from '../_helpers/console'
import { createMockRequest } from '../_helpers/request'
import { seededRandom } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const fail = (): never => {
  throw new Error('cannot read')
}

/** An object whose keys can be listed `times` times and no more. */
const listable = (times: number): object => {
  let left = times
  return new Proxy(
    { a: 1 },
    {
      ownKeys: target => {
        left -= 1
        return left < 0 ? fail() : Reflect.ownKeys(target)
      }
    }
  )
}

const unreadable = (key: string): Record<string, unknown> =>
  Object.defineProperty({ message: 'MARK' }, key, {
    enumerable: true,
    get: fail
  })

/** Logs one record and counts its lines on the console and in the file. */
const logOnce = async (
  config: Options['config'],
  data: Record<string, unknown>
): Promise<{ console: number; file: number; reported: string[] }> => {
  const dir = await createTempDir()
  const logFilePath = path.join(dir, 'app.log')
  const reported: string[] = []
  const { restore, spies } = spyConsole()
  try {
    await writeFile(logFilePath, '')
    const logger = createLogger({
      config: {
        ...config,
        logFilePath,
        onError: ({ error, sink }) => reported.push(`${sink}: ${error}`)
      }
    })
    logger.log('INFO', createMockRequest(), data, { beforeTime: 0n })
    await closeAllFileSinks()
    const text = await readFile(logFilePath, 'utf-8')
    return {
      console: spies.info.mock.calls.length,
      file: text.split('MARK').length - 1,
      reported
    }
  } finally {
    restore()
    await removeTempDir(dir)
  }
}

const REPORTED = 'format: Error: cannot read'

test.each([
  ['json', 'text', () => unreadable('payload')],
  ['text', 'json', () => ({ context: listable(1), message: 'MARK' })]
] as const)(
  'a record that fails only in the %s file is reported, and the %s console prints it',
  async (fileFormat, consoleFormat, record) => {
    const outcome = await logOnce({ consoleFormat, fileFormat }, record())
    expect(outcome).toEqual({ console: 1, file: 0, reported: [REPORTED] })
  }
)

test('a record is in the file or reported, whichever of its reads fails', async () => {
  const wrong: unknown[] = []
  for await (const seed of Array.from({ length: 100 }).keys()) {
    const { pick, upTo } = seededRandom(seed)
    const fileFormat = pick(['json', 'text'] as const)
    const times = upTo(6)
    const record = pick([
      unreadable(pick(['context', 'error', 'payload', 'status'])),
      { [pick(['context', 'payload'])]: listable(times), message: 'MARK' }
    ])
    const { file, reported } = await logOnce(
      { disableInternalLogger: true, fileFormat },
      record
    )
    if (!Bun.deepEquals(reported, file === 1 ? [] : [REPORTED])) {
      wrong.push({ file, fileFormat, reported, seed, times })
    }
  }
  expect(wrong).toEqual([])
})
