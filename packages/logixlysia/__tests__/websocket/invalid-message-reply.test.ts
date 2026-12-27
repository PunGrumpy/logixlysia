import { expect, test } from 'bun:test'
import { Elysia, t, ValidationError } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { awaitOpen } from '../_helpers/await-open'
import { websocketCapability } from '../_helpers/elysia'
import { sleep } from '../_helpers/sleep'

const plugin = () =>
  logixlysia({
    config: { transports: [{ log: () => {} }], useTransportsOnly: true }
  })

/** The hook apps/docs/content/features/websocket.mdx tells an app to add. */
const sendTheError = (app: AnyElysia): AnyElysia =>
  app.onError(({ error }) => {
    if (error instanceof ValidationError && error.type === 'message') {
      return error.message
    }
  })

const answer = (app: AnyElysia): AnyElysia => app.onError(() => 'from the app')

const replyToAnInvalidMessage = async (
  install: (app: AnyElysia) => AnyElysia
): Promise<unknown> => {
  const app: Elysia = install(new Elysia().use(websocketCapability()))
  app
    .ws('/chat', { body: t.Object({ text: t.String() }), message: () => {} })
    .listen(0)
  // 2.0.0-beta.32 refuses an upgrade that is its first request.
  await fetch(`http://localhost:${app.server?.port}/`)
  const socket = new WebSocket(`ws://localhost:${app.server?.port}/chat`)
  const reply = Promise.withResolvers<unknown>()
  socket.addEventListener('message', ({ data }) => reply.resolve(data))
  try {
    await awaitOpen(socket)
    socket.send('{"text":1}')
    return await Promise.race([reply.promise, sleep(1000)])
  } finally {
    socket.close()
    // Bun 1.3 never settles this stop when a socket has just closed.
    await Promise.race([app.stop(true), sleep(50)])
  }
}

test.each<[string, (app: AnyElysia) => AnyElysia]>([
  ['before', app => sendTheError(app).use(plugin())],
  ['after', app => sendTheError(app.use(plugin()))]
])(
  'the documented onError %s the plugin sends the validation error',
  async (_order, install) => {
    const withoutPlugin = await replyToAnInvalidMessage(app => app)
    expect(withoutPlugin).toBeString()
    expect(await replyToAnInvalidMessage(install)).toBe(withoutPlugin)
  }
)

test.each<[string, (app: AnyElysia) => AnyElysia]>([
  ['before', app => answer(app).use(plugin())],
  ['after', app => answer(app.use(plugin()))]
])(
  'an onError of the app %s the plugin answers an invalid message',
  async (_order, install) => {
    expect(await replyToAnInvalidMessage(install)).toBe('from the app')
  }
)
