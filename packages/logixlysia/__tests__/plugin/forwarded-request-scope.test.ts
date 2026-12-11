import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia, useLogger } from '../../src'
import type { Options } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { sleep } from '../_helpers/sleep'
import { waitFor } from '../_helpers/wait-for'

const optionsFor = (memory: MemoryTransport): Options => ({
  config: {
    disableFileLogging: true,
    disableInternalLogger: true,
    transports: [memory],
    useAsyncLocalStorage: true
  }
})

const groupInner = (options: Options): AnyElysia =>
  new Elysia().group('/api', group =>
    group.use(logixlysia(options)).get('/inner', () => 'inner')
  )

const innerLayouts: [string, (options: Options) => AnyElysia][] = [
  ['group', groupInner],
  [
    'guard',
    options =>
      new Elysia().guard({}, guard =>
        guard.use(logixlysia(options)).get('/api/inner', () => 'inner')
      )
  ],
  [
    'sibling modules',
    options =>
      new Elysia()
        .use(new Elysia().use(logixlysia(options)).get('/u', () => 'u'))
        .use(
          new Elysia().use(logixlysia(options)).get('/api/inner', () => 'inner')
        )
  ]
]

const forwardTo = (inner: AnyElysia) => async () => {
  await inner.handle(new Request('http://localhost/api/inner'))
  useLogger().info('outer after inner')
  return 'outer'
}

const waitForAccessLine = (memory: MemoryTransport, path: string) =>
  waitFor(() =>
    memory.records.some(record => record.message === '' && record.path === path)
  )

describe('a request forwarded to an app on the hook path', () => {
  test.each(innerLayouts)(
    'the outer handler keeps its logger after forwarding to an inner app (%s)',
    async (_layout, createInner) => {
      const memory = createMemoryTransport()
      const options = optionsFor(memory)
      const app = new Elysia()
        .use(logixlysia(options))
        .get('/outer', forwardTo(createInner(options)))

      await app.handle(new Request('http://localhost/outer'))
      await waitForAccessLine(memory, '/outer')

      const line = memory.records.find(
        record => record.message === 'outer after inner'
      )
      expect(line?.path).toBe('/outer')
    }
  )

  test('an outer app on the hook path keeps its logger after forwarding', async () => {
    const memory = createMemoryTransport()
    const options = optionsFor(memory)
    const app = new Elysia().group('/o', group =>
      group
        .use(logixlysia(options))
        .get('/outer', forwardTo(groupInner(options)))
    )

    await app.handle(new Request('http://localhost/o/outer'))
    await waitForAccessLine(memory, '/o/outer')

    const line = memory.records.find(
      record => record.message === 'outer after inner'
    )
    expect(line?.path).toBe('/o/outer')
  })

  test("a mounted app on the hook path leaves the outer request's logger in place", async () => {
    const memory = createMemoryTransport()
    const options = optionsFor(memory)
    const inner = groupInner(options)
    // Elysia 2 mounts only a handler function, not an app.
    const app = new Elysia()
      .use(logixlysia(options))
      .onAfterHandle(() => {
        useLogger().info('outer afterHandle')
      })
      .mount('/m', request => inner.handle(request))

    await app.handle(new Request('http://localhost/m/api/inner'))
    await waitForAccessLine(memory, '/m/api/inner')

    const line = memory.records.find(
      record => record.message === 'outer afterHandle'
    )
    expect(line?.path).toBe('/m/api/inner')
  })

  test('after a hook-path request ends, useLogger() at the caller writes nothing', async () => {
    const memory = createMemoryTransport()
    const app = groupInner(optionsFor(memory))

    await app.handle(new Request('http://localhost/api/inner'))
    useLogger().info('after')
    await sleep(20)

    expect(memory.records.some(record => record.message === 'after')).toBe(
      false
    )
  })
})
