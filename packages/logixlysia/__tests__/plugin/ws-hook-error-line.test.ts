import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { awaitOpen } from '../_helpers/await-open'
import { isElysia2, websocketCapability } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'
import { sleep } from '../_helpers/sleep'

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

const text: unknown = 'boom'
const failWithText = (): never => {
  throw text
}

test.each([true, false])(
  'a message hook that throws a string writes one error line (aot: %p)',
  async aot => {
    const memory = createMemoryTransport()
    const plugin = logixlysia({
      config: { transports: [memory], useTransportsOnly: true }
    })
    const app = new Elysia({ aot })
      .use(websocketCapability())
      .use(plugin)
      .ws('/chat', plugin.wrapWs('/chat', { message: failWithText }))
      .listen(0)
    const socket = new WebSocket(`ws://localhost:${app.server?.port}/chat`)
    try {
      socket.addEventListener('open', () => {
        socket.send('one')
        socket.send('two')
      })
      const failed = (): number =>
        memory.records.filter(({ level }) => level === 'ERROR').length
      await memory.waitFor(() => failed() >= 2)
      socket.close()
      await memory.waitFor(record => record.message === 'WebSocket closed')
      expect(failed()).toBe(2)
    } finally {
      // Bun 1.3 never settles this stop when a socket has just closed.
      await Promise.race([app.stop(true), Bun.sleep(50)])
    }
  }
)

test('hooks that fail at the same time write one error line each', async () => {
  const count = 50
  const memory = createMemoryTransport()
  const plugin = logixlysia({
    config: { transports: [memory], useTransportsOnly: true }
  })
  const { promise: query, reject }: PromiseWithResolvers<void> =
    Promise.withResolvers()
  let waiting = 0
  const app = new Elysia({ aot: false })
    .use(websocketCapability())
    .use(plugin)
    .ws(
      '/chat',
      plugin.wrapWs('/chat', {
        message: () => {
          waiting += 1
          if (waiting === count) {
            reject(new Error('no database'))
          }
          return query
        }
      })
    )
    .listen(0)
  const socket = new WebSocket(`ws://localhost:${app.server?.port}/chat`)
  const failed = (): number =>
    memory.records.filter(({ level }) => level === 'ERROR').length
  try {
    socket.addEventListener('open', () => {
      for (let sent = 0; sent < count; sent += 1) {
        socket.send('ping')
      }
    })
    await memory.waitFor(() => failed() >= count)
    socket.close()
    await memory.waitFor(record => record.message === 'WebSocket closed')
    expect(failed()).toBe(count)
  } finally {
    // Bun 1.3 never settles this stop when a socket has just closed.
    await Promise.race([app.stop(true), Bun.sleep(50)])
  }
})

// Elysia 2 always runs the plugin's wrap, whose `onError` writes no second line.
test.skipIf(isElysia2)(
  'a hook error the path filter keeps off the socket line still gets one',
  async () => {
    const memory = createMemoryTransport()
    const plugin = logixlysia({
      config: {
        logFilter: { include: ['/rooms/42'] },
        transports: [memory],
        useTransportsOnly: true
      }
    })
    const app = new Elysia({ aot: false })
      .use(websocketCapability())
      .use(plugin)
      .ws(
        '/rooms/:id',
        plugin.wrapWs('/rooms/:id', {
          message: () => {
            throw new Error('boom')
          }
        })
      )
      .listen(0)
    const socket = new WebSocket(`ws://localhost:${app.server?.port}/rooms/42`)
    try {
      socket.addEventListener('open', () => socket.send('ping'))
      const { message } = await memory.waitFor(({ level }) => level === 'ERROR')
      expect(message).toContain('boom')
    } finally {
      socket.close()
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

const fail = (): never => {
  throw new Error('boom')
}
const failingOpens = {
  '/async-generator': async function* open() {
    await sleep(1)
    yield fail()
  },
  '/generator': function* open() {
    yield fail()
  },
  '/rejects': async () => {
    await Promise.reject(new Error('boom'))
  },
  '/rejects-late': async () => {
    await sleep(10)
    fail()
  },
  '/throws': fail,
  '/throws-text': failWithText
}

test.each(layouts)(
  'an open hook that fails writes one error line, and none for its upgrade (%s)',
  async (_layout, build) => {
    const memory = createMemoryTransport()
    const plugins: ReturnType<typeof logixlysia>[] = []
    const app = build({
      before: root => root.use(websocketCapability()),
      plugin: () => {
        const plugin = logixlysia({
          config: { transports: [memory], useTransportsOnly: true }
        })
        plugins.push(plugin)
        return plugin
      },
      routes: module => {
        module.use(websocketCapability())
        const plugin = plugins.at(-1) ?? logixlysia()
        for (const [path, open] of Object.entries(failingOpens)) {
          module.ws(path, plugin.wrapWs(path, { open }))
        }
        return module
      }
    }).listen(0)
    const paths = Object.keys(failingOpens)
    const sockets = paths.map(
      path => new WebSocket(`ws://localhost:${app.server?.port}${path}`)
    )
    try {
      await Promise.all(sockets.map(awaitOpen))
      await memory.waitFor(() => memory.records.length >= paths.length * 2)
      await sleep(30)

      const lines = memory.records.map(
        ({ level, method, path }) => `${path} ${method} ${level}`
      )
      expect(lines.toSorted()).toEqual(
        paths.flatMap(path => [`${path} GET INFO`, `${path} WS ERROR`])
      )
    } finally {
      for (const socket of sockets) {
        socket.close()
      }
      // Bun 1.3 never settles this stop when a socket has just closed.
      await Promise.race([app.stop(true), Bun.sleep(50)])
    }
  }
)
