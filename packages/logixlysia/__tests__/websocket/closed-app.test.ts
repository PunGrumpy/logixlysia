import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Options } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { websocketCapability } from '../_helpers/elysia'

const APPS = 20

// Bun 1.3 keeps the handler of every server that was ever started.
const FREES_SERVERS = Bun.semver.satisfies(Bun.version, '>=1.4.0')

/** Serves one socket, then stops the server and closes the logger. */
const serveOnce = async (): Promise<WeakRef<object>> => {
  const memory = createMemoryTransport()
  const options: Options = {
    config: { transports: [memory], useTransportsOnly: true }
  }
  const plugin = logixlysia(options)
  const app = new Elysia()
    .use(websocketCapability())
    .use(plugin)
    .ws('/chat', plugin.wrapWs('/chat', { message: () => 'pong' }))
  const listeners = process.listeners('beforeExit')
  app.listen(0)
  // Elysia 1.x adds one that keeps the app by itself.
  for (const listener of process.listeners('beforeExit')) {
    if (!listeners.includes(listener)) {
      process.off('beforeExit', listener)
    }
  }
  const socket = new WebSocket(`ws://127.0.0.1:${app.server?.port}/chat`)
  const { promise, resolve } = Promise.withResolvers<unknown>()
  socket.addEventListener('open', () => socket.send('ping'))
  socket.addEventListener('message', () => socket.close())
  socket.addEventListener('close', resolve)
  await promise
  await memory.waitFor(({ message }) => message === 'WebSocket closed')
  await app.server?.stop(true)
  await flushLogixlysia(options, { close: true })
  return new WeakRef(app)
}

test.skipIf(!FREES_SERVERS)(
  'an app that logged a socket is freed once it is closed',
  async () => {
    const apps: WeakRef<object>[] = []
    const serveNext = async (): Promise<void> => {
      apps.push(await serveOnce())
      if (apps.length < APPS) {
        await serveNext()
      }
    }
    await serveNext()
    Bun.gc(true)
    await Bun.sleep(10)
    Bun.gc(true)
    // The collector can still see the last of them on the stack.
    expect(apps.filter(app => app.deref()).length).toBeLessThan(APPS / 4)
  }
)
