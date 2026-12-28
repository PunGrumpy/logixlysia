import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { LogRotationConfig } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'

const warningsFor = async (
  logRotation: LogRotationConfig
): Promise<unknown[]> => {
  const { restore, spies } = spyConsole(['info', 'warn'])
  try {
    const app = new Elysia()
      .use(logixlysia({ config: { disableFileLogging: true, logRotation } }))
      .get('/', () => 'ok')
    await app.handle(new Request('http://localhost/'))
    return spies.warn.mock.calls.flat()
  } finally {
    restore()
  }
}

test.each<LogRotationConfig>([
  { maxFiles: 5 },
  { maxFiles: '7d' },
  { compress: true },
  { compress: true, compression: 'gzip', maxFiles: 5 }
])('startup warns once that %j never rotates', async logRotation => {
  const warnings = await warningsFor(logRotation)

  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain('logRotation')
  expect(warnings[0]).toContain('maxSize or interval')
})

test.each<LogRotationConfig>([
  {},
  { compress: false },
  { maxFiles: 5, maxSize: '10m' },
  { compress: true, interval: '1d' }
])('startup says nothing about %j', async logRotation => {
  expect(await warningsFor(logRotation)).toEqual([])
})
