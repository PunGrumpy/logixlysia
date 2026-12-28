import { expect, test } from 'bun:test'
import { Elysia, t } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { awaitOpen } from '../_helpers/await-open'
import { isElysia2 } from '../_helpers/elysia'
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

/** Opens a socket, sends the messages, closes it, and waits for its lines. */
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
    // The upgrade itself did not fail.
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
