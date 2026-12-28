import {
  afterEach,
  beforeEach,
  expect,
  setSystemTime,
  spyOn,
  test
} from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src/index'
import type { Options } from '../../src/interfaces'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const HOUR_MS = 3_600_000

let dir = ''
beforeEach(async () => {
  dir = await createTempDir()
})
afterEach(async () => {
  setSystemTime()
  await removeTempDir(dir)
})

/** An app that rotates its log each hour, and the reports it gets. */
const hourlyApp = (): {
  reports: string[]
  /** Sends `count` requests one after another, each written on its own. */
  send: (count: number) => Promise<void>
} => {
  const reports: string[] = []
  const options: Options = {
    config: {
      disableInternalLogger: true,
      logFilePath: path.join(dir, 'app.log'),
      logRotation: { interval: '1h' },
      onError: ({ error, sink }) => {
        reports.push(`${sink}: ${(error as Error).message}`)
      },
      showStartupMessage: false
    }
  }
  const app = new Elysia().use(logixlysia(options)).get('/', () => 'ok')
  const send = async (count: number): Promise<void> => {
    if (count > 0) {
      await app.handle(new Request('http://localhost/'))
      await flushLogixlysia(options)
      await send(count - 1)
    }
  }
  return { reports, send }
}

const linesPerFile = async (): Promise<number[]> => {
  const names = await fs.readdir(dir)
  const texts = await Promise.all(
    names.toSorted().map(name => fs.readFile(path.join(dir, name), 'utf-8'))
  )
  return texts.map(text => text.split('\n').length - 1)
}

test('a rotation that keeps failing is tried and reported once in each interval', async () => {
  const { reports, send } = hourlyApp()
  const start = Date.now()
  await send(1)

  const rename = spyOn(fs, 'rename').mockRejectedValue(new Error('EACCES'))
  try {
    setSystemTime(new Date(start + 2 * HOUR_MS))
    await send(20)
    expect(reports).toEqual(['rotation: EACCES'])

    setSystemTime(new Date(start + 2.5 * HOUR_MS))
    await send(20)
    expect(reports).toHaveLength(1)

    setSystemTime(new Date(start + 3.5 * HOUR_MS))
    await send(20)
    expect(reports).toHaveLength(2)
    expect(await linesPerFile()).toEqual([61])
  } finally {
    rename.mockRestore()
  }

  setSystemTime(new Date(start + 5 * HOUR_MS))
  await send(1)
  expect(reports).toHaveLength(2)
  expect(await linesPerFile()).toEqual([1, 61])
})
