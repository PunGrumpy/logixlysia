import { expect, test } from 'bun:test'
import { Elysia, t } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { awaitOpen } from '../_helpers/await-open'
import { isElysia2, websocketCapability } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'
import { sleep } from '../_helpers/sleep'

const memoryPlugin = (config: Options['config'] = {}) => {
  const memory = createMemoryTransport()
  const plugin = logixlysia({
    config: { ...config, transports: [memory], useTransportsOnly: true }
  })
  const failures = () =>
    memory.records
      .filter(({ level }) => level !== 'INFO')
      .map(({ level, message, method, path, status }) =>
        [level, method, path, status ?? '-', message].join(' ')
      )
  return { failures, memory, plugin }
}

const talk = async (app: Elysia, messages: string[]): Promise<void> => {
  app.listen(0)
  const socket = new WebSocket(`ws://localhost:${app.server?.port}/chat`)
  try {
    await awaitOpen(socket)
    for (const message of messages) {
      socket.send(message)
    }
    await sleep(30)
    socket.close()
    await sleep(30)
  } finally {
    // Bun 1.3 never settles this stop when a socket has just closed.
    await Promise.race([app.stop(true), sleep(50)])
  }
}

const lastFailure = new Error('no database')
const hooks = {
  close: () => {
    throw new Error('close failed')
  },
  message: (_socket: unknown, { text }: { text: string }) => {
    throw text === 'same' ? lastFailure : new Error(`no ${text}`)
  }
}

// Elysia does not run the plugin's error hook for a route behind a setup
// plugin, and Elysia 2 gives it no way to tell a socket from its upgrade.
test
  .skipIf(isElysia2)
  .each(layouts.filter(([layout]) => layout !== 'setup plugin'))(
  'each failed hook and each invalid message of a socket gets one line (%s)',
  async (_layout, build) => {
    const { failures, memory, plugin } = memoryPlugin()
    const app = build({
      before: root => root,
      plugin: () => plugin,
      routes: module => {
        ;(module as unknown as Elysia).ws('/chat', {
          body: t.Object({ text: t.String() }),
          ...hooks
        })
        return module
      }
    })
    await talk(app as unknown as Elysia, [
      '{"text":"one"}',
      '{"text":1}',
      '{"text":"same"}',
      '{"text":"same"}'
    ])

    expect(failures()).toEqual([
      'ERROR WS /chat - no one',
      'WARNING WS /chat - Validation failed (message): /text',
      'ERROR WS /chat - no database',
      'ERROR WS /chat - no database',
      'ERROR WS /chat - close failed'
    ])
    const upgrades = memory.records.filter(({ method }) => method === 'GET')
    expect(upgrades.map(({ level }) => level)).toEqual(['INFO'])
  }
)

// Elysia puts a `code` of its own there for a request that failed.
test.skipIf(isElysia2).each([false, true])(
  'a `code` that the app has in its context does not make it a request (aot: %p)',
  async aot => {
    const { failures, plugin } = memoryPlugin()
    const app = new Elysia({ aot })
      .use(plugin)
      .derive(() => ({ code: 'ROOM1' }))
      .ws('/chat', {
        message: (_socket, message) => {
          throw new Error(`no ${message}`)
        }
      })
    await talk(app as unknown as Elysia, ['one', 'two'])
    expect(failures()).toEqual([
      'ERROR WS /chat - no one',
      'ERROR WS /chat - no two'
    ])
  }
)

test.skipIf(isElysia2).each([false, true])(
  'wrapWs gets a line for a message its hook never saw (disableWebSocketLogging: %p)',
  async disableWebSocketLogging => {
    const { failures, plugin } = memoryPlugin({ disableWebSocketLogging })
    const received: string[] = []
    const app = new Elysia().use(plugin).ws('/chat', {
      body: t.Object({ text: t.String() }),
      ...plugin.wrapWs('/chat', {
        message: (_socket, message) => {
          received.push((message as { text: string }).text)
        }
      })
    })
    await talk(app as unknown as Elysia, ['{"text":"one"}', '{"text":1}'])

    expect(received).toEqual(['one'])
    expect(failures()).toEqual([
      'WARNING WS /chat - Validation failed (message): /text'
    ])
  }
)

test.skipIf(isElysia2)(
  'the path filter holds for the line of a failed socket hook',
  async () => {
    const { memory, plugin } = memoryPlugin({
      logFilter: { exclude: ['/chat'] }
    })
    const app = new Elysia().use(plugin).ws('/chat', hooks)
    await talk(app as unknown as Elysia, ['{"text":"one"}'])
    expect(memory.records).toEqual([])
  }
)

const fail = (): never => {
  throw new Error('boom')
}
const failingOpens: Record<string, { open: () => unknown }> = {
  '/throws': { open: fail },
  // Elysia 2 hands these to the error hook as if a request of its own failed.
  ...(!isElysia2 && {
    '/generator': {
      *open() {
        yield fail()
      }
    },
    '/rejects': {
      open: async () => {
        await Promise.reject(new Error('boom'))
      }
    }
  })
}

const openEach = async (app: Elysia, paths: string[]): Promise<void> => {
  app.listen(0)
  const sockets = paths.map(
    path => new WebSocket(`ws://localhost:${app.server?.port}${path}`)
  )
  try {
    await Promise.allSettled(sockets.map(awaitOpen))
    await sleep(30)
  } finally {
    for (const socket of sockets) {
      socket.close()
    }
    // Bun 1.3 never settles this stop when a socket has just closed.
    await Promise.race([app.stop(true), sleep(50)])
  }
}

const linesOf = ({ memory }: ReturnType<typeof memoryPlugin>): string[] =>
  memory.records
    .map(({ level, message, method, path }) =>
      [path, method, level, message].join(' ').trim()
    )
    .toSorted()

const openFailures = Object.keys(failingOpens)
  .toSorted()
  .flatMap(path => [`${path} GET INFO`, `${path} WS ERROR boom`])

test.each(layouts.filter(([layout]) => layout !== 'setup plugin'))(
  'an open hook that fails gets a line of the socket, and a refused upgrade keeps its own (%s)',
  async (_layout, build) => {
    const logged = memoryPlugin()
    const app = build({
      before: root => root.use(websocketCapability()),
      plugin: () => logged.plugin,
      routes: module => {
        module.use(websocketCapability())
        for (const [path, open] of Object.entries(failingOpens)) {
          module.ws(path, open)
        }
        return module.ws('/refused', { beforeHandle: fail })
      }
    })
    await openEach(app as unknown as Elysia, [
      ...Object.keys(failingOpens),
      '/refused'
    ])

    expect(linesOf(logged)).toEqual(
      ['/refused GET ERROR boom', ...openFailures].toSorted()
    )
    const sockets = logged.memory.records.filter(
      ({ method }) => method === 'WS'
    )
    expect(sockets.filter(({ status }) => status !== undefined)).toEqual([])
  }
)

test.each([false, true])(
  'an open hook gets that line whatever `code` the app has, and with wrapWs too (aot: %p)',
  async aot => {
    const logged = memoryPlugin({ disableWebSocketLogging: true })
    const app = new Elysia({ aot })
      .use(websocketCapability())
      .use(logged.plugin)
      .derive(() => ({ code: 'ROOM1' }))
    for (const [path, open] of Object.entries(failingOpens)) {
      app.ws(path, logged.plugin.wrapWs(path, open))
    }
    await openEach(app as unknown as Elysia, Object.keys(failingOpens))
    expect(linesOf(logged)).toEqual(openFailures)
  }
)
