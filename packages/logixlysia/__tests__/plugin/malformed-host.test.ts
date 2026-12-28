import { afterEach, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import path from 'node:path'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Options } from '../../src'
import { spyConsole } from '../_helpers/console'
import { seededRandom } from '../_helpers/seeded'
import type { Seeded } from '../_helpers/seeded'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

/*
 * A client can send any Host header. Bun puts it into `request.url` as it is,
 * and Elysia still routes the request by its path (2.x for most hosts).
 */

const TARGET = '/orders/7?token=planted'

let dir = ''

afterEach(async () => {
  await removeTempDir(dir)
})

const send = async (port: number, host: string): Promise<void> => {
  const { promise, reject, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  const socket = connect(port, '127.0.0.1')
  socket.on('error', reject)
  socket.on('close', () => resolve())
  socket.on('data', () => {})
  socket.write(
    `GET ${TARGET} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`
  )
  await promise
}

/** Sends a request with each host: how many reached the app, and their lines. */
const linesFor = async (
  hosts: string[],
  config: Options['config'] = {}
): Promise<{ printed: string[]; received: number; written: string[] }> => {
  dir = await createTempDir()
  const file = path.join(dir, 'app.log')
  const options = {
    config: { ...config, logFilePath: file, showStartupMessage: false }
  }
  const console = spyConsole(['log', 'info', 'warn', 'error'])
  // Bun turns some hosts away itself.
  let received = 0
  const app = new Elysia()
    .use(logixlysia(options))
    .onRequest(() => {
      received += 1
    })
    .get('/orders/:id', () => 'an order')
    .listen(0)
  try {
    const port = app.server?.port ?? 0
    await Promise.all(hosts.map(host => send(port, host)))
    await flushLogixlysia(options)
  } finally {
    await app.stop(true)
    console.restore()
  }
  const written = await readFile(file, 'utf-8').catch(() => '')
  return {
    printed: Object.values(console.spies).flatMap(spy =>
      spy.mock.calls.flat().map(String)
    ),
    received,
    written: written.split('\n').filter(line => line !== '')
  }
}

const BROKEN = ['x:99999', 'a%zz', '[', '[::1', 'a:b', 'x:1:2', '%', '::']
const PIECES = [...BROKEN, 'shop', '.', ':', '80', ']', '@', '{', '<', '|', '^']

const hostOf = ({ pick, upTo }: Seeded): string =>
  Array.from({ length: 1 + upTo(4) }, () => pick(PIECES)).join('')

const HOSTS = [
  ...BROKEN,
  ...Array.from({ length: 60 }, (_, seed) => hostOf(seededRandom(seed)))
]

test('the path is logged without the host and the query, whatever the host', async () => {
  const { printed, received, written } = await linesFor(HOSTS)
  expect(received).toBeGreaterThan(BROKEN.length)
  expect(printed).toHaveLength(received)
  expect(written).toHaveLength(received)
  for (const line of written) {
    expect(line).toContain(' GET /orders/7 ')
  }
  for (const line of printed) {
    expect(line).toContain(' /orders/7 ')
    expect(line).not.toContain('planted')
  }
})

test('the query is logged when logQueryParams asks for it', async () => {
  const { received, written } = await linesFor(['x:99999'], {
    logQueryParams: true
  })
  expect(received).toBe(1)
  expect(written.join('\n')).toContain(` GET ${TARGET} 200 `)
})

test.each([
  ['include', { include: ['/orders/*'] }, true],
  ['exclude', { exclude: ['/orders/*'] }, false]
])('logFilter.%s sees the path', async (_option, logFilter, isLogged) => {
  const { received, written } = await linesFor(BROKEN, { logFilter })
  expect(received).toBeGreaterThan(0)
  expect(written).toHaveLength(isLogged ? received : 0)
})
