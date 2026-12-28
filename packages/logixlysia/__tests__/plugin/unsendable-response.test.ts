import { expect, test } from 'bun:test'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { layouts } from '../_helpers/layouts'

const fail = (): never => {
  throw Response.error()
}

/** Bun before 1.4 sends the 0, and no client can read that answer. */
const statusFrom = async (url: URL): Promise<number | 'unreadable'> => {
  try {
    const { status } = await fetch(url)
    return status
  } catch {
    return 'unreadable'
  }
}

test.each(
  layouts.flatMap(([layout, build]) =>
    [
      { handler: () => Response.error(), name: 'returned' },
      {
        handler: async () => await Promise.resolve(Response.error()),
        name: 'resolved'
      },
      { handler: fail, name: 'thrown' }
    ].map(({ handler, name }) => [name, layout, build, handler] as const)
  )
)(
  'a %s Response.error() is logged as a failure with the status 500 (%s)',
  async (_name, _layout, build, handler) => {
    const memory = createMemoryTransport()
    const app = build({
      before: root => root,
      plugin: () =>
        logixlysia({
          config: { transports: [memory], useTransportsOnly: true }
        }),
      routes: module => module.get('/', handler)
    })
    // The runner fails a test in which a server reports an error.
    const server = Bun.serve({
      error: () => new Response('failed', { status: 500 }),
      fetch: request => app.fetch(request),
      port: 0
    })
    try {
      const sent = await statusFrom(server.url)
      await memory.waitFor(() => memory.records.length > 0)
      expect([500, 'unreadable']).toContain(sent)
      expect(
        memory.records.map(({ level, status }) => [level, status])
      ).toEqual([['ERROR', 500]])
    } finally {
      await server.stop(true)
    }
  }
)

test.each(layouts)(
  'no line of a route that sets the status 0 says other than ERROR 500 (%s)',
  async (_layout, build) => {
    const memory = createMemoryTransport()
    const app = build({
      before: root => root,
      plugin: () =>
        logixlysia({
          config: { transports: [memory], useTransportsOnly: true }
        }),
      routes: module =>
        module.get('/', ({ set }) => {
          set.status = 0
          return 'never sent'
        })
    })
    const server = Bun.serve({
      error: () => new Response('failed', { status: 500 }),
      fetch: request => app.fetch(request),
      port: 0
    })
    try {
      const sent = await statusFrom(server.url)
      await memory.waitFor(() => memory.records.length > 0)
      expect(sent).toBe(500)
      expect([
        ...new Set(
          memory.records.map(({ level, status }) => `${level} ${status}`)
        )
      ]).toEqual(['ERROR 500'])
    } finally {
      await server.stop(true)
    }
  }
)
