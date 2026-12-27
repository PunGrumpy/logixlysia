import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { awaitOpen } from '../_helpers/await-open'
import { websocketCapability } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'
import { waitFor } from '../_helpers/wait-for'

interface LineMeta {
  request?: { method?: string; url?: string }
  status?: number
}

type Transport = ReturnType<typeof createTransport>

const createTransport = () =>
  mock((_level: unknown, _message: unknown, _meta?: unknown) => {})

const loggerFor = (transport: Transport) =>
  logixlysia({
    config: {
      disableFileLogging: true,
      disableInternalLogger: true,
      showStartupMessage: false,
      transports: [{ log: transport }]
    }
  })

const getLines = (transport: Transport, path: string) =>
  transport.mock.calls.filter(call => {
    const meta = call[2] as LineMeta | undefined
    return (
      meta?.request?.method === 'GET' && (meta.request.url ?? '').endsWith(path)
    )
  })

const waitForLine = async (transport: Transport, path: string) => {
  await waitFor(() => getLines(transport, path).length > 0)
  const [line] = getLines(transport, path)
  if (!line) {
    throw new Error(`no GET line for ${path} within 1s`)
  }
  return { level: line[0], meta: line[2] as LineMeta }
}

const portOf = (app: { server: { port?: number } | null }): number => {
  const port = app.server?.port
  if (port === undefined) {
    throw new Error('server did not start')
  }
  return port
}

const openAndClose = async (port: number, path: string): Promise<void> => {
  const socket = new WebSocket(`ws://localhost:${port}${path}`)
  await awaitOpen(socket)
  socket.close()
}

const echo = {
  message(ws: { send: (data: unknown) => unknown }, data: unknown) {
    ws.send(data)
  }
}

describe('the HTTP line of a WebSocket upgrade', () => {
  test('an upgrade that succeeds is logged with 101', async () => {
    const transport = createTransport()
    const app = new Elysia()
      .use(websocketCapability())
      .use(loggerFor(transport))
      .ws('/ws', echo)
      .listen(0)

    try {
      await openAndClose(portOf(app), '/ws')
      const line = await waitForLine(transport, '/ws')
      expect(line.meta.status).toBe(101)
      expect(line.level).toBe('INFO')
    } finally {
      await app.stop()
    }
  })

  test('a refused upgrade keeps its 400', async () => {
    const transport = createTransport()
    const app = new Elysia()
      .use(websocketCapability())
      .use(loggerFor(transport))
      .ws('/ws', echo)
      .listen(0)

    try {
      const response = await fetch(`http://localhost:${portOf(app)}/ws`, {
        headers: { upgrade: 'websocket' }
      })
      expect(response.status).toBe(400)
      const line = await waitForLine(transport, '/ws')
      expect(line.meta.status).toBe(400)
    } finally {
      await app.stop()
    }
  })

  test('a normal route with an Upgrade header keeps its 200', async () => {
    const transport = createTransport()
    const app = new Elysia()
      .use(websocketCapability())
      .use(loggerFor(transport))
      .ws('/ws', echo)
      .get('/plain', () => 'ok')
      .listen(0)

    try {
      const response = await fetch(`http://localhost:${portOf(app)}/plain`, {
        headers: { upgrade: 'websocket' }
      })
      expect(response.status).toBe(200)
      const line = await waitForLine(transport, '/plain')
      expect(line.meta.status).toBe(200)
    } finally {
      await app.stop()
    }
  })

  test('a later sibling module logs its upgrade with 101', async () => {
    const usersTransport = createTransport()
    const chatTransport = createTransport()
    const users = new Elysia()
      .use(loggerFor(usersTransport))
      .get('/u', () => 'user')
    const chat = new Elysia()
      .use(websocketCapability())
      .use(loggerFor(chatTransport))
      .ws('/ws', echo)
    const app = new Elysia()
      .use(websocketCapability())
      .use(users)
      .use(chat)
      .listen(0)

    try {
      await openAndClose(portOf(app), '/ws')
      const linesOnBoth = () => [
        ...getLines(usersTransport, '/ws'),
        ...getLines(chatTransport, '/ws')
      ]
      await waitFor(() => linesOnBoth().length > 0)
      // Which instance writes the line differs between Elysia 1.4 and 2;
      // the status must not.
      expect(linesOnBoth().map(call => (call[2] as LineMeta).status)).toEqual([
        101
      ])
    } finally {
      await app.stop()
    }
  })

  test('an app that calls server.upgrade() itself gets its answer', async () => {
    const transport = createTransport()
    const answers: unknown[] = []
    const app = new Elysia()
      .use(websocketCapability())
      .use(loggerFor(transport))
      .use(loggerFor(transport))
      .ws('/ws', echo)
      .get('/own', ({ request, server }) => {
        const upgraded = server?.upgrade(request, { data: {} })
        answers.push(upgraded)
        return upgraded ? undefined : 'refused'
      })
      .listen(0)

    try {
      await openAndClose(portOf(app), '/own')
      const response = await fetch(`http://localhost:${portOf(app)}/own`)

      expect(await response.text()).toBe('refused')
      expect(answers).toEqual([true, false])
      await waitFor(() => getLines(transport, '/own').length > 1)
      const lines = getLines(transport, '/own')
      expect(lines.map(call => (call[2] as LineMeta).status)).toEqual([
        101, 200
      ])
    } finally {
      await app.stop()
    }
  })

  test('an app that upgrades in a hook before the plugin gets its answer', async () => {
    const transport = createTransport()
    const answers: unknown[] = []
    const app: AnyElysia = new Elysia({ aot: false })
      .use(websocketCapability())
      .onRequest(({ request }) => {
        answers.push(app.server?.upgrade(request, { data: {} }))
        return 'upgraded'
      })
      .use(loggerFor(transport))
      .ws('/ws', echo)
      .listen(0)

    try {
      await openAndClose(portOf(app), '/ws')
      const { meta } = await waitForLine(transport, '/ws')

      expect(answers).toEqual([true])
      expect(meta.status).toBe(101)
    } finally {
      await app.stop()
    }
  })

  test.each(layouts)(
    'an app that hands the request to another one that upgrades it: %s',
    async (_layout, build) => {
      const inner = createTransport()
      const outer = createTransport()
      const upgrading = build({
        before: app => app,
        plugin: () => loggerFor(inner),
        routes: routed =>
          routed.get('/ws', ({ request }) => {
            app.server?.upgrade(request, { data: {} })
          })
      })
      const app: AnyElysia = new Elysia()
        .use(websocketCapability())
        .use(loggerFor(outer))
        .ws('/other', echo)
        .get('/ws', ({ request }) => upgrading.handle(request))
        .listen(0)

      try {
        await openAndClose(portOf(app), '/ws')
        const lines = await Promise.all(
          [inner, outer].map(transport => waitForLine(transport, '/ws'))
        )
        expect(lines.map(({ meta }) => meta.status)).toEqual([101, 101])
      } finally {
        await app.stop()
      }
    }
  )

  test('two apps in one process each see their own upgrades', async () => {
    const first = createTransport()
    const second = createTransport()
    const firstApp = new Elysia()
      .use(websocketCapability())
      .use(loggerFor(first))
      .ws('/ws', echo)
      .listen(0)
    const secondApp = new Elysia()
      .use(websocketCapability())
      .use(loggerFor(second))
      .ws('/ws', echo)
      .listen(0)

    try {
      await openAndClose(portOf(firstApp), '/ws')
      await openAndClose(portOf(secondApp), '/ws')
      const firstLine = await waitForLine(first, '/ws')
      const secondLine = await waitForLine(second, '/ws')
      expect(firstLine.meta.status).toBe(101)
      expect(secondLine.meta.status).toBe(101)
    } finally {
      await firstApp.stop()
      await secondApp.stop()
    }
  })

  test('app.handle without a server is unchanged', async () => {
    const transport = createTransport()
    const app = new Elysia().use(loggerFor(transport)).get('/plain', () => 'ok')

    const response = await app.handle(
      new Request('http://localhost/plain', {
        headers: { upgrade: 'websocket' }
      })
    )
    expect(response.status).toBe(200)
    const line = await waitForLine(transport, '/plain')
    expect(line.meta.status).toBe(200)
  })
})
