import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { awaitOpen } from '../_helpers/await-open'
import { isElysia2, websocketCapability } from '../_helpers/elysia'

const setup = () => {
  const memory = createMemoryTransport()
  const plugin = logixlysia({
    config: { transports: [memory], useTransportsOnly: true }
  })
  return { memory, plugin }
}

// The plugin's wrap has to be the outer one, and Elysia 2 nests wraps the
// other way round.
const wrapped = (plugin: AnyElysia, answer: unknown): AnyElysia => {
  const answering = () => () => answer
  return isElysia2
    ? new Elysia().use(plugin).wrap(answering)
    : new Elysia().wrap(answering).use(plugin)
}

const apps: {
  build: (plugin: AnyElysia) => AnyElysia
  methods: string[]
  name: string
}[] = [
  {
    build: plugin => new Elysia().use(plugin).onBeforeHandle(() => null),
    // Elysia 1.x throws for a HEAD here, and that fails the test runner.
    methods: ['GET', 'POST'],
    name: 'a beforeHandle returns null'
  },
  {
    build: plugin => new Elysia().use(plugin),
    methods: ['GET', 'HEAD', 'POST'],
    name: 'a handler returns null'
  },
  {
    build: plugin => wrapped(plugin, undefined),
    methods: ['GET', 'HEAD', 'POST'],
    name: 'a wrap resolves to undefined'
  },
  {
    build: plugin => wrapped(plugin, null),
    methods: ['GET', 'HEAD', 'POST'],
    name: 'a wrap resolves to null'
  }
]

const cases = apps.flatMap(({ build, methods, name }) =>
  methods.flatMap(method =>
    [false, true].map(development => ({ build, development, method, name }))
  )
)

describe('a request that ends without a Response', () => {
  test.each(cases)(
    'is logged with the status the client got when $name ($method, development: $development)',
    async ({ build, development, method }) => {
      const { memory, plugin } = setup()
      const app = build(plugin)
        .get('/', () => null)
        .post('/', () => null)
        .listen({ development, port: 0 })
      try {
        const url = `http://localhost:${app.server?.port}/`
        const { status } = await fetch(url, { method })
        await memory.waitFor(() => true)
        expect(memory.records.map(line => line.status)).toEqual([status])
      } finally {
        await app.stop(true)
      }
    }
  )

  test('is logged with 101 when it opened a WebSocket', async () => {
    const { memory, plugin } = setup()
    const app = new Elysia()
      .use(websocketCapability())
      .use(plugin)
      .ws('/ws', {})
      .listen({ development: false, port: 0 })
    const socket = new WebSocket(`ws://localhost:${app.server?.port}/ws`)
    try {
      await awaitOpen(socket)
      const { status } = await memory.waitFor(line => line.path === '/ws')
      expect(status).toBe(101)
    } finally {
      socket.close()
      // Bun 1.3 never settles this stop when a socket has just closed.
      await Promise.race([app.stop(true), Bun.sleep(50)])
    }
  })
})
