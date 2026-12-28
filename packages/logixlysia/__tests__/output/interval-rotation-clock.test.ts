import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src/index'
import type { Options } from '../../src/interfaces'
import { seededRandom } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const HOURS = 12

let dir = ''
afterEach(async () => {
  setSystemTime()
  await removeTempDir(dir)
})

/** How many files twelve hours of traffic rotate after the clock jumped. */
const rotatedAfter = async (jumpMs: number): Promise<number> => {
  dir = await createTempDir()
  const options: Options = {
    config: {
      disableInternalLogger: true,
      logFilePath: path.join(dir, 'app.log'),
      logRotation: { interval: '1h' },
      showStartupMessage: false
    }
  }
  const app = new Elysia().use(logixlysia(options)).get('/', () => 'ok')
  const send = async (): Promise<void> => {
    await app.handle(new Request('http://localhost/'))
    await flushLogixlysia(options)
  }

  await send()
  const jumped = Date.now() + jumpMs
  const sendAtHour = async (hour: number): Promise<void> => {
    setSystemTime(new Date(jumped + hour * HOUR_MS))
    await send()
    if (hour < HOURS) {
      await sendAtHour(hour + 1)
    }
  }
  await sendAtHour(1)
  const files = await fs.readdir(dir)
  return files.length - 1
}

const { upTo } = seededRandom(10)
const minutesBack = Array.from({ length: 8 }, () => 1 + upTo(72 * 60))

test.each(minutesBack)(
  'a clock set back %d minutes makes one rotation late',
  async minutes => {
    expect(await rotatedAfter(-minutes * MINUTE_MS)).toBe(HOURS - 1)
  }
)
