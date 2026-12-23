import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { websocketCapability } from '../_helpers/elysia'

test.each([true, false])(
  'a throwing message hook writes one error line (aot: %p)',
  async aot => {
    const memory = createMemoryTransport()
    const plugin = logixlysia({
      config: { transports: [memory], useTransportsOnly: true }
    })
    const app = new Elysia({ aot })
      .use(websocketCapability())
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

test('an error a hook threw is still logged when a request fails with it', async () => {
  const shared = new Error('no database')
  const fail = (): never => {
    throw shared
  }
  const memory = createMemoryTransport()
  const plugin = logixlysia({
    config: { transports: [memory], useTransportsOnly: true }
  })
  // Inside group() Elysia 1.x writes the line first and hands the plugin what
  // an afterHandle throws later, as it does with a failed message hook.
  const app = new Elysia()
    .use(websocketCapability())
    .group('/api', group =>
      group
        .use(plugin)
        .guard({ afterHandle: fail }, guarded => guarded.get('/x', () => 'ok'))
    )
    .ws('/chat', plugin.wrapWs('/chat', { message: fail }))
    .listen(0)
  const failRequest = async (): Promise<number> => {
    memory.clear()
    await app.handle(new Request('http://localhost/api/x'))
    await memory.waitFor(({ level }) => level === 'ERROR')
    return memory.records.length
  }
  const socket = new WebSocket(`ws://localhost:${app.server?.port}/chat`)
  try {
    const before = await failRequest()
    socket.addEventListener('open', () => socket.send('ping'))
    await memory.waitFor(({ message }) => message.includes('hook failed'))
    expect(await failRequest()).toBe(before)
  } finally {
    socket.close()
    // Bun 1.3 never settles this stop when a socket has just closed.
    await Promise.race([app.stop(true), Bun.sleep(50)])
  }
})
