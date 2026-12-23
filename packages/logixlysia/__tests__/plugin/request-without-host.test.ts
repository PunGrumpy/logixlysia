import { afterEach, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import path from 'node:path'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Options } from '../../src'
import { spyConsole } from '../_helpers/console'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

/*
 * An HTTP/1.0 client may send no Host header, as health checks do, and Bun then
 * gives a `request.url` without an origin.
 */

let dir = ''

afterEach(async () => {
  await removeTempDir(dir)
})

const send = async (port: number, target: string): Promise<void> => {
  const { promise, reject, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  const socket = connect(port, '127.0.0.1')
  socket.on('error', reject)
  socket.on('close', () => resolve())
  socket.on('data', () => {})
  socket.write(`GET ${target} HTTP/1.0\r\n\r\n`)
  await promise
}

/** Sends each target, and returns what the console and the log file got. */
const linesFor = async (
  targets: string[],
  config: Options['config'] = {}
): Promise<string[]> => {
  dir = await createTempDir()
  const file = path.join(dir, 'app.log')
  const options = {
    config: { ...config, logFilePath: file, showStartupMessage: false }
  }
  const console = spyConsole(['log', 'info', 'warn', 'error'])
  const app = new Elysia().use(logixlysia(options)).listen(0)
  try {
    await Promise.all(
      targets.map(target => send(app.server?.port ?? 0, target))
    )
    await flushLogixlysia(options)
  } finally {
    await app.stop(true)
    console.restore()
  }
  const printed = Object.values(console.spies).flatMap(spy =>
    spy.mock.calls.flat().map(String)
  )
  const written = await readFile(file, 'utf-8')
  return [...printed, ...written.split('\n')].filter(line => line.trim() !== '')
}

test('its query stays out of the console and the log file', async () => {
  const lines = await linesFor(['/orders?token=planted-1#planted-2'])
  expect(lines).toHaveLength(2)
  for (const line of lines) {
    expect(line).toContain('/orders')
    expect(line).not.toContain('planted')
  }
})

test('its query is logged when logQueryParams asks for it', async () => {
  const lines = await linesFor(['/orders?page=2'], { logQueryParams: true })
  expect(lines).toHaveLength(2)
  for (const line of lines) {
    expect(line).toContain('/orders?page=2 ')
  }
})

test('a path filter reads its path without the query', async () => {
  const lines = await linesFor(['/health?probe=1', '//health/kept'], {
    logFilter: { exclude: ['/health', '/kept'] }
  })
  expect(lines).toHaveLength(2)
  for (const line of lines) {
    expect(line).toContain('//health/kept')
  }
})
