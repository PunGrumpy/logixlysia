import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'

test.each([true, false])(
  'a throwing message hook writes one error line (aot: %p)',
  async aot => {
    const memory = createMemoryTransport()
    const plugin = logixlysia({
      config: { transports: [memory], useTransportsOnly: true }
    })
    const app = new Elysia({ aot })
      .use(plugin)
      .ws(
        '/chat',
        plugin.wrapWs('/chat', {
          message: () => {
            throw new Error('boom')
          }
        })
      )
      .listen(0)
    const socket = new WebSocket(`ws://localhost:${app.server?.port}/chat`)
    try {
      socket.addEventListener('open', () => socket.send('ping'))
      await memory.waitFor(record => record.level === 'ERROR')
      socket.close()
      await memory.waitFor(record => record.message === 'WebSocket closed')

      const errors = memory.records.filter(({ level }) => level === 'ERROR')
      expect(errors.map(({ message, status }) => [message, status])).toEqual([
        ['WebSocket message hook failed: boom', undefined]
      ])
    } finally {
      // Bun 1.3 never settles this stop when a socket has just closed.
      await Promise.race([app.stop(true), Bun.sleep(50)])
    }
  }
)
