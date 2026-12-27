import { expect, test } from 'bun:test'
import { Elysia, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import type { LogLevel, RequestScopedLogger } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import { websocketCapability } from '../_helpers/elysia'
import { laterTurns } from '../_helpers/later-turns'
import { waitFor } from '../_helpers/wait-for'

/** Where the module with the socket stands among the app's modules. */
const places: Record<
  string,
  (app: AnyElysia, chat: AnyElysia, users: AnyElysia) => AnyElysia
> = {
  'the first module': (app, chat, users) => app.use(chat).use(users),
  'the only module': (app, chat) => app.use(chat),
  'the second module': (app, chat, users) => app.use(users).use(chat)
}

const endings: {
  ending: string
  hook: object
  level: LogLevel
  code: number
}[] = [
  { code: 101, ending: 'is made', hook: {}, level: 'INFO' },
  {
    code: 403,
    ending: 'is refused by a hook',
    hook: { beforeHandle: () => status(403) },
    level: 'WARNING'
  }
]

/** Ends when the socket is closed, whether it was ever open or not. */
const connect = async (url: URL): Promise<void> => {
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  const socket = new WebSocket(url)
  socket.addEventListener('open', () => socket.close())
  socket.addEventListener('close', () => resolve())
  await promise
}

test.each(
  Object.entries(places).flatMap(([place, mount]) =>
    endings.map(ending => ({ ...ending, mount, place }))
  )
)(
  'an upgrade in $place that $ending has a line with what a derive told `log`',
  async ({ code, hook, level, mount }) => {
    const lines = createMemoryTransport()
    const others = createMemoryTransport()
    const pluginFor = (transport: typeof lines) =>
      logixlysia({
        config: {
          requestId: { generator: () => 'id-1' },
          transports: [transport],
          useTransportsOnly: true
        }
      })
    const chat = new Elysia()
      .use(websocketCapability())
      .use(pluginFor(lines))
      .derive(({ log }: { log: RequestScopedLogger }) => {
        log.mergeContext({ user: 'u1' })
        return {}
      })
      .ws('/chat', {
        ...hook,
        message: (socket, message) => {
          socket.send(message)
        }
      })
    const users = new Elysia().use(pluginFor(others)).get('/users', () => 'ok')
    const app = mount(
      new Elysia().use(websocketCapability()),
      chat,
      users
    ).listen(0)

    try {
      await connect(new URL('/chat', app.server?.url))
      await waitFor(() => lines.records.length + others.records.length > 0)
      await laterTurns()
      expect(
        lines.records.map(record => ({
          code: record.status,
          id: record.requestId,
          level: record.level,
          user: record.context?.user
        }))
      ).toEqual([{ code, id: 'id-1', level, user: 'u1' }])
      expect(others.records).toEqual([])
    } finally {
      await app.stop(true)
    }
  }
)
