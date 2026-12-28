import { expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

test('a JSON console and a JSON file get the same line of a value that differs at each read', async () => {
  const dir = await createTempDir()
  const { restore, spies } = spyConsole()
  try {
    const logFilePath = path.join(dir, 'app.log')
    const options: Options = {
      config: { consoleFormat: 'json', fileFormat: 'json', logFilePath }
    }
    let reads = 0
    const cart = {
      toJSON: () => {
        reads += 1
        return { reads }
      }
    }
    const app = new Elysia().use(logixlysia(options)).get('/pay', ({ log }) => {
      log.info('paid', { cart })
      return 'ok'
    })

    await app.handle(new Request('http://localhost/pay'))
    await flushLogixlysia(options, { close: true })

    const printed = spies.info.mock.calls.map(([line]) => `${line}\n`).join('')
    expect(printed).toContain('"message":"paid"')
    expect(await readFile(logFilePath, 'utf-8')).toBe(printed)
  } finally {
    restore()
    await removeTempDir(dir)
  }
})
